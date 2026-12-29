#!/usr/bin/env python3
"""
Hypercube Pinball — PyTorch CUDA Double DQN + MLP Trainer
=========================================================
Optimized for NVIDIA RTX 4060 Ti (8GB VRAM) or any CUDA-capable GPU (falls back to CPU).

Architecture matches the browser's PinballMLAgent (index.html) 1:1:
  - Input:  12 normalized pinball state features
  - Hidden: Linear(12, 24) -> LeakyReLU(0.05) -> Linear(24, 16) -> LeakyReLU(0.05)
  - Output: Linear(16, 8) clamped to [-30, 30] (8 discrete flipper actions)
  - Total:  848 parameters

Usage (RTX 4060 Ti / CUDA):
  pip install torch --index-url https://download.pytorch.org/whl/cu124
  pip install -r scripts/requirements-cuda.txt
  python scripts/train_dqn_cuda.py --device cuda --preset balanced --steps 250000 --out hypercube_cuda_dqn.json

Then open Hypercube Pinball -> 🧠 ML -> click "📥 読込" (Import JSON) to load the trained weights!
"""

from __future__ import annotations

import argparse
import json
import math
import os
import time
from typing import Dict, Optional, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F

# =============================================================================
# 1. PLAYFIELD GEOMETRY (matches index.html)
# =============================================================================
LEFT_WALL_X = 16.0
DIVIDER_X = 468.0
MAIN_CX = (LEFT_WALL_X + DIVIDER_X) * 0.5  # 242.0
HYPERCUBE_CY = 292.0
DOME_CX = 260.0
DOME_CY = 260.0
DOME_R = 244.0
BALL_R = 9.0
GRAVITY = 820.0
MAX_SPEED = 1120.0

# 4 Flippers: [LL, LR, ML, MR]
# (px, py, length, rest_angle, active_angle)
FLIPPER_CFG = [
    (148.0, 704.0, 74.0, 0.44, -0.56),
    (336.0, 704.0, 74.0, math.pi - 0.44, math.pi + 0.56),
    (34.0, 516.0, 64.0, 0.48, -0.58),
    (450.0, 516.0, 64.0, math.pi - 0.48, math.pi + 0.58),
]

# 8 Discrete Actions -> [LL, LR, ML, MR]
DQN_ACTION_FLIPS = [
    [0.0, 0.0, 0.0, 0.0],  # 0: IDLE
    [1.0, 0.0, 0.0, 0.0],  # 1: LL
    [0.0, 1.0, 0.0, 0.0],  # 2: LR
    [0.0, 0.0, 1.0, 0.0],  # 3: ML
    [0.0, 0.0, 0.0, 1.0],  # 4: MR
    [1.0, 0.0, 1.0, 0.0],  # 5: Lx2
    [0.0, 1.0, 0.0, 1.0],  # 6: Rx2
    [0.0, 0.0, 1.0, 1.0],  # 7: MIDx2
]

PRESET_PROFILES: Dict[str, Dict[str, float]] = {
    # Pro Pinball DQfD balanced baseline
    "balanced": {
        "cube_hit_r": 2.4,
        "inside_r": 0.45,
        "upward_r": 0.28,
        "drain_r": -8.0,
        "flip_cost": -0.05,
        "lower_dist": 31.0,
        "mid_dist": 28.0,
        "imitate_w": 0.35,
    },
    # Konidaris & Barto Skill-Chaining inspired aggressive core attacker
    "aggressive": {
        "cube_hit_r": 3.6,
        "inside_r": 0.85,
        "upward_r": 0.50,
        "drain_r": -6.5,
        "flip_cost": -0.02,
        "lower_dist": 35.0,
        "mid_dist": 33.0,
        "imitate_w": 0.25,
    },
    # Defensive ball-saver & strict idle discipline
    "defensive": {
        "cube_hit_r": 1.8,
        "inside_r": 0.30,
        "upward_r": 0.18,
        "drain_r": -12.0,
        "flip_cost": -0.09,
        "lower_dist": 28.0,
        "mid_dist": 24.0,
        "imitate_w": 0.40,
    },
}


# =============================================================================
# 2. EXACT 12 -> 24 -> 16 -> 8 MLP Q-NETWORK
# =============================================================================
class HypercubeQNet(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.fc1 = nn.Linear(12, 24)
        self.fc2 = nn.Linear(24, 16)
        self.fc3 = nn.Linear(16, 8)
        self._init_weights()

    def _init_weights(self) -> None:
        s1 = math.sqrt(2.0 / 12.0) * 0.65
        s2 = math.sqrt(2.0 / 24.0) * 0.65
        s3 = math.sqrt(2.0 / 16.0) * 0.45
        nn.init.uniform_(self.fc1.weight, -s1, s1)
        nn.init.zeros_(self.fc1.bias)
        nn.init.uniform_(self.fc2.weight, -s2, s2)
        nn.init.zeros_(self.fc2.bias)
        nn.init.uniform_(self.fc3.weight, -s3, s3)
        nn.init.zeros_(self.fc3.bias)
        with torch.no_grad():
            self.fc3.bias[0] = 0.18  # Slight initial preference for IDLE

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h1 = F.leaky_relu(self.fc1(x), negative_slope=0.05)
        h2 = F.leaky_relu(self.fc2(h1), negative_slope=0.05)
        q = self.fc3(h2)
        return torch.clamp(q, -30.0, 30.0)

    def clamp_weights_(self) -> None:
        with torch.no_grad():
            self.fc1.weight.clamp_(-6.0, 6.0)
            self.fc1.bias.clamp_(-6.0, 6.0)
            self.fc2.weight.clamp_(-6.0, 6.0)
            self.fc2.bias.clamp_(-6.0, 6.0)
            self.fc3.weight.clamp_(-6.0, 6.0)
            self.fc3.bias.clamp_(-12.0, 12.0)

    def to_browser_weights(self) -> Dict[str, object]:
        def r4(t: torch.Tensor):
            return [[round(float(v), 4) for v in row] for row in t.detach().cpu().tolist()]

        def r4_1d(t: torch.Tensor):
            return [round(float(v), 4) for v in t.detach().cpu().tolist()]

        return {
            "W1": r4(self.fc1.weight),
            "b1": r4_1d(self.fc1.bias),
            "W2": r4(self.fc2.weight),
            "b2": r4_1d(self.fc2.bias),
            "W3": r4(self.fc3.weight),
            "b3": r4_1d(self.fc3.bias),
        }

    def load_browser_weights(self, w: Dict[str, object], device: torch.device) -> None:
        with torch.no_grad():
            self.fc1.weight.copy_(torch.tensor(w["W1"], dtype=torch.float32, device=device))
            self.fc1.bias.copy_(torch.tensor(w["b1"], dtype=torch.float32, device=device))
            self.fc2.weight.copy_(torch.tensor(w["W2"], dtype=torch.float32, device=device))
            self.fc2.bias.copy_(torch.tensor(w["b2"], dtype=torch.float32, device=device))
            self.fc3.weight.copy_(torch.tensor(w["W3"], dtype=torch.float32, device=device))
            self.fc3.bias.copy_(torch.tensor(w["b3"], dtype=torch.float32, device=device))
        self.clamp_weights_()


# =============================================================================
# 3. GPU-VECTORIZED HYPERCUBE PINBALL ENVIRONMENT
# =============================================================================
class VectorizedPinballEnv:
    """Runs N pinball tables in parallel on CUDA/CPU tensors at 20Hz decision rate."""

    def __init__(self, num_envs: int, device: torch.device, profile: Dict[str, float]) -> None:
        self.N = num_envs
        self.device = device
        self.profile = profile
        self.action_flips = torch.tensor(DQN_ACTION_FLIPS, dtype=torch.float32, device=device)

        self.px = torch.tensor([f[0] for f in FLIPPER_CFG], dtype=torch.float32, device=device)
        self.py = torch.tensor([f[1] for f in FLIPPER_CFG], dtype=torch.float32, device=device)
        self.flen = torch.tensor([f[2] for f in FLIPPER_CFG], dtype=torch.float32, device=device)
        self.rest_a = torch.tensor([f[3] for f in FLIPPER_CFG], dtype=torch.float32, device=device)
        self.act_a = torch.tensor([f[4] for f in FLIPPER_CFG], dtype=torch.float32, device=device)

        self.x = torch.zeros(num_envs, device=device)
        self.y = torch.zeros(num_envs, device=device)
        self.vx = torch.zeros(num_envs, device=device)
        self.vy = torch.zeros(num_envs, device=device)
        self.inside_cube = torch.zeros(num_envs, dtype=torch.bool, device=device)
        self.target_x = torch.full((num_envs,), MAIN_CX, device=device)
        self.f_angle = self.rest_a.unsqueeze(0).repeat(num_envs, 1)
        self.ep_score = torch.zeros(num_envs, device=device)
        self.ep_steps = torch.zeros(num_envs, dtype=torch.long, device=device)
        self.reset_all()

    def reset_all(self) -> torch.Tensor:
        mask = torch.ones(self.N, dtype=torch.bool, device=self.device)
        self._reset_mask(mask)
        return self.get_obs()[0]

    def _reset_mask(self, mask: torch.Tensor) -> None:
        n = int(mask.sum().item())
        if n == 0:
            return
        # Spawn across upper playfield & flipper approaches for rich state coverage
        self.x[mask] = torch.empty(n, device=self.device).uniform_(LEFT_WALL_X + 28.0, DIVIDER_X - 28.0)
        self.y[mask] = torch.empty(n, device=self.device).uniform_(95.0, 420.0)
        self.vx[mask] = torch.empty(n, device=self.device).uniform_(-260.0, 260.0)
        self.vy[mask] = torch.empty(n, device=self.device).uniform_(-180.0, 220.0)
        self.inside_cube[mask] = False
        self.target_x[mask] = MAIN_CX + torch.empty(n, device=self.device).uniform_(-85.0, 85.0)
        self.f_angle[mask] = self.rest_a.unsqueeze(0)
        self.ep_score[mask] = 0.0
        self.ep_steps[mask] = 0

    def _measure_flippers(self, bx: torch.Tensor, by: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Returns (dist [N,4], t [N,4], cy [N,4]) from ball to each flipper segment."""
        ax = self.px.unsqueeze(0)
        ay = self.py.unsqueeze(0)
        ex = ax + torch.cos(self.f_angle) * self.flen.unsqueeze(0)
        ey = ay + torch.sin(self.f_angle) * self.flen.unsqueeze(0)

        dx = ex - ax
        dy = ey - ay
        len_sq = (dx * dx + dy * dy).clamp_min(1e-5)

        px_b = bx.unsqueeze(1) - ax
        py_b = by.unsqueeze(1) - ay
        t = ((px_b * dx + py_b * dy) / len_sq).clamp(0.0, 1.0)
        cx = ax + t * dx
        cy = ay + t * dy
        dist = torch.sqrt((bx.unsqueeze(1) - cx) ** 2 + (by.unsqueeze(1) - cy) ** 2 + 1e-6)
        return dist, t, cy

    def get_obs(self) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        pred_x = self.x + self.vx * 0.035
        pred_y = self.y + self.vy * 0.035
        dist, t, cy = self._measure_flippers(pred_x, pred_y)

        obs = torch.empty((self.N, 12), dtype=torch.float32, device=self.device)
        obs[:, 0] = ((self.x - MAIN_CX) / 226.0).clamp(-1.0, 1.0)
        obs[:, 1] = ((self.y - 390.0) / 390.0).clamp(-1.0, 1.0)
        obs[:, 2] = (self.vx / 880.0).clamp(-1.0, 1.0)
        obs[:, 3] = (self.vy / 880.0).clamp(-1.0, 1.0)
        obs[:, 4] = torch.exp(-dist[:, 0] / 58.0) * 2.0 - 1.0
        obs[:, 5] = (t[:, 0] * 2.0 - 1.0).clamp(-1.0, 1.0)
        obs[:, 6] = torch.exp(-dist[:, 1] / 58.0) * 2.0 - 1.0
        obs[:, 7] = (t[:, 1] * 2.0 - 1.0).clamp(-1.0, 1.0)
        obs[:, 8] = torch.exp(-dist[:, 2] / 52.0) * 2.0 - 1.0
        obs[:, 9] = torch.exp(-dist[:, 3] / 52.0) * 2.0 - 1.0
        obs[:, 10] = torch.where(self.inside_cube, 1.0, -1.0)
        obs[:, 11] = ((self.target_x - self.x) / 226.0).clamp(-1.0, 1.0)
        return obs, dist, t, cy

    def expert_actions(self, dist: torch.Tensor, t: torch.Tensor, cy: torch.Tensor) -> torch.Tensor:
        """Vectorized Pro-Pinball expert teacher matching computeExpertAction() in index.html."""
        approaching = self.vy > -55.0
        ld = self.profile["lower_dist"]
        md = self.profile["mid_dist"]

        ll = approaching & (dist[:, 0] < ld) & (t[:, 0] >= 0.14) & (self.y <= cy[:, 0] + 15.0)
        lr = approaching & (dist[:, 1] < ld) & (t[:, 1] >= 0.14) & (self.y <= cy[:, 1] + 15.0)
        both_low = ll & lr
        lr_closer = dist[:, 1] < dist[:, 0]
        ll = torch.where(both_low & lr_closer, torch.zeros_like(ll), ll)
        lr = torch.where(both_low & (~lr_closer), torch.zeros_like(lr), lr)

        ml = approaching & (dist[:, 2] < md) & (t[:, 2] >= 0.14) & (self.y <= cy[:, 2] + 13.0)
        mr = approaching & (dist[:, 3] < md) & (t[:, 3] >= 0.14) & (self.y <= cy[:, 3] + 13.0)

        act = torch.zeros(self.N, dtype=torch.long, device=self.device)
        act = torch.where(mr, torch.full_like(act, 4), act)
        act = torch.where(ml, torch.full_like(act, 3), act)
        act = torch.where(ml & mr, torch.full_like(act, 7), act)
        act = torch.where(lr, torch.full_like(act, 2), act)
        act = torch.where(ll, torch.full_like(act, 1), act)
        act = torch.where(lr & mr, torch.full_like(act, 6), act)
        act = torch.where(ll & ml, torch.full_like(act, 5), act)
        return act

    def step(self, actions: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        """Advances 0.05s (20Hz decision interval via 4 physics substeps)."""
        flips = self.action_flips[actions]  # [N, 4]
        reward = torch.zeros(self.N, device=self.device)
        # Small flip energy cost to prevent spamming flippers when ball is far away
        reward += flips.sum(dim=1) * self.profile["flip_cost"]

        substeps = 4
        dt = 0.05 / substeps

        for _ in range(substeps):
            prev_angle = self.f_angle.clone()
            target_a = torch.where(flips > 0.5, self.act_a.unsqueeze(0), self.rest_a.unsqueeze(0))
            max_delta = torch.where(flips > 0.5, 22.0 * dt, 14.0 * dt)
            diff_a = (target_a - self.f_angle).clamp(-max_delta, max_delta)
            self.f_angle = self.f_angle + diff_a
            ang_vel = (self.f_angle - prev_angle) / dt

            # Ball integration
            self.vy = self.vy + GRAVITY * dt
            self.x = self.x + self.vx * dt
            self.y = self.y + self.vy * dt

            # Side walls
            hit_l = self.x < LEFT_WALL_X + BALL_R
            self.x = torch.where(hit_l, torch.full_like(self.x, LEFT_WALL_X + BALL_R), self.x)
            self.vx = torch.where(hit_l, self.vx.abs() * 0.78, self.vx)

            hit_r = self.x > DIVIDER_X - BALL_R
            self.x = torch.where(hit_r, torch.full_like(self.x, DIVIDER_X - BALL_R), self.x)
            self.vx = torch.where(hit_r, -self.vx.abs() * 0.78, self.vx)

            # Top dome
            dx_d = self.x - DOME_CX
            dy_d = self.y - DOME_CY
            dist_d = torch.sqrt(dx_d * dx_d + dy_d * dy_d + 1e-6)
            hit_dome = (self.y < DOME_CY) & (dist_d > DOME_R - BALL_R)
            nx_d = dx_d / dist_d
            ny_d = dy_d / dist_d
            vn_d = self.vx * nx_d + self.vy * ny_d
            self.x = torch.where(hit_dome, DOME_CX + nx_d * (DOME_R - BALL_R), self.x)
            self.y = torch.where(hit_dome, DOME_CY + ny_d * (DOME_R - BALL_R), self.y)
            self.vx = torch.where(hit_dome & (vn_d > 0), self.vx - 1.75 * vn_d * nx_d, self.vx)
            self.vy = torch.where(hit_dome & (vn_d > 0), self.vy - 1.75 * vn_d * ny_d, self.vy)

            # Lower apron funnels feeding toward lower flippers
            # Left apron: (16, 636) -> (148, 704)
            apron_l_y = 636.0 + (self.x - 16.0) * (68.0 / 132.0)
            hit_al = (self.x < 148.0) & (self.y > apron_l_y - BALL_R) & (self.y < 720.0)
            self.y = torch.where(hit_al, apron_l_y - BALL_R, self.y)
            self.vx = torch.where(hit_al, self.vx + 110.0 * dt * 12.0, self.vx)
            self.vy = torch.where(hit_al & (self.vy > 0), self.vy * 0.45, self.vy)

            # Right apron: (468, 636) -> (336, 704)
            apron_r_y = 636.0 + (468.0 - self.x) * (68.0 / 132.0)
            hit_ar = (self.x > 336.0) & (self.y > apron_r_y - BALL_R) & (self.y < 720.0)
            self.y = torch.where(hit_ar, apron_r_y - BALL_R, self.y)
            self.vx = torch.where(hit_ar, self.vx - 110.0 * dt * 12.0, self.vx)
            self.vy = torch.where(hit_ar & (self.vy > 0), self.vy * 0.45, self.vy)

            # Hypercube core region & edge hits around (MAIN_CX, HYPERCUBE_CY)
            dx_c = self.x - MAIN_CX
            dy_c = self.y - HYPERCUBE_CY
            dist_c = torch.sqrt(dx_c * dx_c + dy_c * dy_c + 1e-6)
            in_shell = (dist_c > 72.0) & (dist_c < 108.0)
            in_core = dist_c <= 72.0
            self.inside_cube = in_core

            # Edge collision (stochastic hole passage + ricochet)
            hit_edge = in_shell & (torch.rand(self.N, device=self.device) < 0.22)
            nx_c = dx_c / dist_c
            ny_c = dy_c / dist_c
            vn_c = self.vx * nx_c + self.vy * ny_c
            self.vx = torch.where(hit_edge, self.vx - 1.85 * vn_c * nx_c + torch.randn_like(self.vx) * 35.0, self.vx)
            self.vy = torch.where(hit_edge, self.vy - 1.85 * vn_c * ny_c + torch.randn_like(self.vy) * 35.0, self.vy)
            reward += torch.where(hit_edge, self.profile["cube_hit_r"], 0.0)
            self.ep_score += torch.where(hit_edge, 180.0, 0.0)

            # Interior ricochet bonus
            reward += torch.where(in_core, self.profile["inside_r"] * dt * 4.0, 0.0)
            self.ep_score += torch.where(in_core, 28.0, 0.0)

            # Center launch hole around (242, 578)
            dx_h = self.x - MAIN_CX
            dy_h = self.y - 578.0
            in_hole = (dx_h * dx_h + dy_h * dy_h) < (18.0 * 18.0)
            launch_ang = torch.empty(self.N, device=self.device).uniform_(-0.28, 0.28)
            self.vx = torch.where(in_hole, torch.sin(launch_ang) * 960.0, self.vx)
            self.vy = torch.where(in_hole, -torch.cos(launch_ang) * 960.0, self.vy)
            reward += torch.where(in_hole, 1.5, 0.0)
            self.ep_score += torch.where(in_hole, 150.0, 0.0)

            # Flipper collisions (all 4 flippers)
            dist_f, t_f, cy_f = self._measure_flippers(self.x, self.y)
            hit_f = dist_f < (BALL_R + 7.2)
            any_f_hit = hit_f.any(dim=1)
            if any_f_hit.any():
                # Pick closest colliding flipper
                closest_idx = dist_f.argmin(dim=1)
                idx_row = torch.arange(self.N, device=self.device)
                f_act = flips[idx_row, closest_idx]
                f_t = t_f[idx_row, closest_idx]
                f_av = ang_vel[idx_row, closest_idx].abs()
                is_left = (closest_idx == 0) | (closest_idx == 2)

                # Aiming direction based on contact point t along flipper
                aim_x = torch.where(
                    is_left,
                    (f_t - 0.52) * 520.0 + (self.target_x - self.x) * 0.45,
                    (0.52 - f_t) * 520.0 + (self.target_x - self.x) * 0.45,
                )
                kick_vy = -torch.where(f_act > 0.5, 640.0 + 300.0 * f_t + f_av * 14.0, 260.0)
                self.y = torch.where(any_f_hit, cy_f[idx_row, closest_idx] - (BALL_R + 7.5), self.y)
                self.vx = torch.where(any_f_hit, aim_x.clamp(-620.0, 620.0), self.vx)
                self.vy = torch.where(any_f_hit, kick_vy.clamp(-980.0, -180.0), self.vy)

                good_kick = any_f_hit & (f_act > 0.5) & (f_t >= 0.15)
                reward += torch.where(good_kick, 1.6 + self.profile["upward_r"], 0.0)
                self.ep_score += torch.where(good_kick, 45.0, 0.0)

            # Speed clamp
            spd = torch.sqrt(self.vx * self.vx + self.vy * self.vy + 1e-6)
            over = spd > MAX_SPEED
            scale = MAX_SPEED / spd
            self.vx = torch.where(over, self.vx * scale, self.vx)
            self.vy = torch.where(over, self.vy * scale, self.vy)

        # Upward motion shaping
        reward += torch.where(self.vy < -280.0, self.profile["upward_r"] * 0.15, 0.0)
        self.ep_steps += 1

        # Drain or max episode length (1200 steps = 60s simulated ball)
        drained = self.y > 768.0
        timeout = self.ep_steps >= 1200
        done = drained | timeout
        reward += torch.where(drained, self.profile["drain_r"], 0.0)

        finished_scores = self.ep_score[done].clone()
        self._reset_mask(done)
        next_obs, _, _, _ = self.get_obs()
        return next_obs, reward, done, finished_scores


# =============================================================================
# 4. GPU RING-BUFFER REPLAY MEMORY
# =============================================================================
class ReplayBuffer:
    def __init__(self, capacity: int, device: torch.device) -> None:
        self.cap = capacity
        self.device = device
        self.s = torch.zeros((capacity, 12), dtype=torch.float32, device=device)
        self.a = torch.zeros(capacity, dtype=torch.long, device=device)
        self.r = torch.zeros(capacity, dtype=torch.float32, device=device)
        self.s2 = torch.zeros((capacity, 12), dtype=torch.float32, device=device)
        self.done = torch.zeros(capacity, dtype=torch.float32, device=device)
        self.exp_a = torch.zeros(capacity, dtype=torch.long, device=device)
        self.ptr = 0
        self.size = 0

    def push_batch(
        self,
        s: torch.Tensor,
        a: torch.Tensor,
        r: torch.Tensor,
        s2: torch.Tensor,
        done: torch.Tensor,
        exp_a: torch.Tensor,
    ) -> None:
        n = s.shape[0]
        idx = (torch.arange(n, device=self.device) + self.ptr) % self.cap
        self.s[idx] = s
        self.a[idx] = a
        self.r[idx] = r
        self.s2[idx] = s2
        self.done[idx] = done.float()
        self.exp_a[idx] = exp_a
        self.ptr = (self.ptr + n) % self.cap
        self.size = min(self.cap, self.size + n)

    def sample(self, batch_size: int):
        idx = torch.randint(0, self.size, (batch_size,), device=self.device)
        return self.s[idx], self.a[idx], self.r[idx], self.s2[idx], self.done[idx], self.exp_a[idx]


# =============================================================================
# 5. MAIN TRAINING LOOP
# =============================================================================
def train(args: argparse.Namespace) -> None:
    if args.device == "auto":
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    else:
        device = torch.device(args.device)

    gpu_name = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"
    print(f"[Hypercube DQN+MLP] Device: {device} ({gpu_name}) | Preset: {args.preset}")

    profile = PRESET_PROFILES[args.preset]
    num_envs = args.num_envs if args.num_envs > 0 else (512 if device.type == "cuda" else 64)

    env = VectorizedPinballEnv(num_envs, device, profile)
    online = HypercubeQNet().to(device)
    target = HypercubeQNet().to(device)

    if args.import_weights:
        with open(args.import_weights, "r", encoding="utf-8") as f:
            loaded = json.load(f)
        w = loaded.get("weights", loaded)
        online.load_browser_weights(w, device)
        print(f"Loaded initial weights from {args.import_weights}")

    target.load_state_dict(online.state_dict())
    optimizer = torch.optim.AdamW(online.parameters(), lr=args.lr, weight_decay=4e-5)
    replay = ReplayBuffer(args.replay_size, device)

    total_env_steps = 0
    total_episodes = 0
    best_ep_score = 0.0
    best_state = {k: v.clone() for k, v in online.state_dict().items()}
    recent_scores = []

    t0 = time.time()
    iters = max(1, args.steps // num_envs)
    imitate_w = profile["imitate_w"] if args.imitate_weight < 0 else args.imitate_weight

    for it in range(1, iters + 1):
        obs, dist, t_pos, cy = env.get_obs()
        exp_a = env.expert_actions(dist, t_pos, cy)

        progress = it / iters
        eps = max(0.04, 0.35 * (1.0 - progress) + 0.04 * progress)

        with torch.no_grad():
            q_vals = online(obs)
            greedy_a = q_vals.argmax(dim=1)
            rand_a = torch.randint(0, 8, (num_envs,), device=device)
            use_rand = torch.rand(num_envs, device=device) < eps
            actions = torch.where(use_rand, rand_a, greedy_a)

        next_obs, rewards, dones, fin_scores = env.step(actions)
        replay.push_batch(obs, actions, rewards, next_obs, dones, exp_a)
        total_env_steps += num_envs

        if fin_scores.numel() > 0:
            total_episodes += fin_scores.numel()
            scores_list = fin_scores.detach().cpu().tolist()
            recent_scores.extend(scores_list)
            if len(recent_scores) > 200:
                recent_scores = recent_scores[-200:]
            max_s = max(scores_list)
            if max_s > best_ep_score:
                best_ep_score = max_s
                best_state = {k: v.clone() for k, v in online.state_dict().items()}

        # Double DQN + DQfD Margin Update
        if replay.size >= args.batch_size:
            for _ in range(args.updates_per_iter):
                s, a, r, s2, d, ea = replay.sample(args.batch_size)
                q_pred = online(s)
                q_sa = q_pred.gather(1, a.unsqueeze(1)).squeeze(1)

                with torch.no_grad():
                    next_a = online(s2).argmax(dim=1, keepdim=True)
                    next_q = target(s2).gather(1, next_a).squeeze(1)
                    td_target = (r + args.gamma * (1.0 - d) * next_q).clamp(-30.0, 30.0)

                dqn_loss = F.smooth_l1_loss(q_sa, td_target)

                # Optional DQfD large-margin supervision (margin = 0.8)
                if imitate_w > 0.0:
                    margin = torch.full_like(q_pred, 0.8)
                    margin.scatter_(1, ea.unsqueeze(1), 0.0)
                    q_exp = q_pred.gather(1, ea.unsqueeze(1))
                    margin_loss = ((q_pred + margin).max(dim=1, keepdim=True).values - q_exp).mean()
                    loss = dqn_loss + imitate_w * margin_loss
                else:
                    loss = dqn_loss

                optimizer.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(online.parameters(), 2.0)
                optimizer.step()
                online.clamp_weights_()

            # Polyak soft target network update
            with torch.no_grad():
                for tp, op in zip(target.parameters(), online.parameters()):
                    tp.data.mul_(1.0 - args.tau).add_(op.data, alpha=args.tau)

        if it % max(1, iters // 10) == 0 or it == iters:
            elapsed = time.time() - t0
            sps = total_env_steps / max(elapsed, 1e-6)
            avg_s = sum(recent_scores) / max(1, len(recent_scores))
            print(
                f"Iter {it:4d}/{iters} | Steps: {total_env_steps:7d} ({sps:,.0f}/s) | "
                f"Eps: {eps:.2f} | Episodes: {total_episodes:5d} | "
                f"AvgScore: {avg_s:7.1f} | Best: {best_ep_score:7.1f}"
            )

    # Export best weights in browser-ready JSON format
    online.load_state_dict(best_state)
    payload = {
        "version": "hc_dqn_v2",
        "alg": "dqn_mlp",
        "architecture": [12, 24, 16, 8],
        "activation": "leaky_relu_0.05",
        "name": args.name or f"CUDA {args.preset.capitalize()} DQN",
        "preset": args.preset,
        "episode": max(1, total_episodes),
        "bestEpScore": int(round(best_ep_score)),
        "trainedWith": f"PyTorch {torch.__version__} ({gpu_name})",
        "weights": online.to_browser_weights(),
    }

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    print(f"\nSaved browser-ready DQN+MLP weights -> {args.out} (848 params)")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Train Hypercube Pinball 12->24->16->8 Double DQN+MLP on CUDA GPU")
    p.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto", help="Compute device (default: auto)")
    p.add_argument("--preset", choices=list(PRESET_PROFILES.keys()), default="balanced", help="Reward & style preset")
    p.add_argument("--steps", type=int, default=250000, help="Total simulated environment steps (default: 250000)")
    p.add_argument("--num-envs", type=int, default=0, help="Parallel environments (0 = 512 on CUDA, 64 on CPU)")
    p.add_argument("--batch-size", type=int, default=512, help="Replay minibatch size (default: 512)")
    p.add_argument("--replay-size", type=int, default=100000, help="Replay buffer capacity (default: 100000)")
    p.add_argument("--updates-per-iter", type=int, default=4, help="Gradient updates per env step batch")
    p.add_argument("--lr", type=float, default=1.5e-3, help="AdamW learning rate")
    p.add_argument("--gamma", type=float, default=0.95, help="Discount factor")
    p.add_argument("--tau", type=float, default=0.02, help="Target network soft update rate")
    p.add_argument("--imitate-weight", type=float, default=-1.0, help="DQfD margin weight (<0 uses preset default, 0=pure DQN)")
    p.add_argument("--import-weights", type=str, default="", help="Optional existing JSON weights to fine-tune")
    p.add_argument("--name", type=str, default="", help="Display label stored in exported JSON")
    p.add_argument("--out", type=str, default="hypercube_cuda_dqn.json", help="Output JSON path")
    return p.parse_args()


if __name__ == "__main__":
    train(parse_args())
