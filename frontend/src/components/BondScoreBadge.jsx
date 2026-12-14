import React from "react";

function getBondScoreTier(score = 0) {
  if (score >= 200) return { key: "deep", label: "Deep bond" };
  if (score >= 75) return { key: "close", label: "Close" };
  if (score >= 25) return { key: "warm", label: "Warm" };
  if (score >= 1) return { key: "spark", label: "Spark" };
  return { key: "new", label: "New bond" };
}

/**
 * Custom S+ve vector emblem representing mutual Bond Score:
 * two interlocking cyan/coral bond links crowned with a warm gold spark.
 */
export const BondScoreIcon = ({ size = 18, className = "" }) => (
  <svg
    viewBox="0 0 28 28"
    width={size}
    height={size}
    className={className}
    fill="none"
    aria-hidden="true"
  >
    <g transform="rotate(-28 10.6 15)">
      <rect
        x="3.6"
        y="9.6"
        width="13.5"
        height="10"
        rx="5"
        fill="#7fe3ff"
        stroke="#0f1c2e"
        strokeWidth="1.65"
      />
      <rect x="6.6" y="12.6" width="7.5" height="4" rx="2" fill="#ffffff" />
    </g>
    <g transform="rotate(28 17.4 15)">
      <rect
        x="10.9"
        y="9.6"
        width="13.5"
        height="10"
        rx="5"
        fill="#ff9d82"
        stroke="#0f1c2e"
        strokeWidth="1.65"
      />
      <rect x="13.9" y="12.6" width="7.5" height="4" rx="2" fill="#ffffff" />
    </g>
    <path
      d="M14 3.5L15.45 8.15L20.1 9.6L15.45 11.05L14 15.7L12.55 11.05L7.9 9.6L12.55 8.15Z"
      fill="#ffec94"
      stroke="#0f1c2e"
      strokeWidth="1.45"
      strokeLinejoin="round"
    />
  </svg>
);

export const BondScoreBadge = ({
  score = 0,
  showLabel = false,
  showTier = false,
  compact = false,
  size = 18,
}) => {
  const safeScore = Number.isFinite(Number(score)) ? Number(score) : 0;
  const tier = getBondScoreTier(safeScore);

  return (
    <span
      className={`bond-score-pill tier-${tier.key}${compact ? " compact" : ""}`}
      title={`Bond score: ${safeScore} (${tier.label}) — grows as you chat together`}
      aria-label={`Bond score ${safeScore}, ${tier.label}`}
    >
      <BondScoreIcon size={size} className="bond-score-svg" />
      {showLabel && <span className="bond-score-text">Bond score</span>}
      <strong className="bond-score-num">{safeScore}</strong>
      {showTier && <span className="bond-score-tier">{tier.label}</span>}
    </span>
  );
};

export default BondScoreBadge;
