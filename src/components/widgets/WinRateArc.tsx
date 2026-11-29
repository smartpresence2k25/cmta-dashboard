"use client";

import React from "react";

interface WinRateArcProps {
  /** 0..100 */
  winRate: number;
  size?: number;
}

/** Win-rate dial. The arc is tinted by what the number means, not by which bot it belongs to:
 * above 50% reads buy-green, below reads sell-red. Callers used to pass an arbitrary brand colour,
 * which is how teal and lavender ended up on a trading page. */
export function WinRateArc({ winRate, size = 46 }: WinRateArcProps) {
  const strokeWidth = 4;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, winRate));
  const offset = circumference - (clamped / 100) * circumference;
  // --color-buy / --color-sell / --color-line from app/globals.css (SVG stroke cannot use a Tailwind class here)
  const stroke = clamped >= 50 ? "#26c281" : "#ef4d5f";

  return (
    <div
      className="relative flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      title={`Win rate ${clamped.toFixed(1)}%`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="#26282b"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <span className="num absolute text-2xs font-semibold text-fg">{Math.round(clamped)}%</span>
    </div>
  );
}
