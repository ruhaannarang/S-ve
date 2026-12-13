import React, { useEffect, useRef, useState } from "react";
import { BOND_CELEBRATE_EVENT } from "../utils/celebration";
import ReactionIcon from "./ReactionIcon";

const HEART_COLORS = ["#ff8f82", "#ffd8cc", "#ffea85", "#9cebff"];

const PARTICLES = [
  { left: "7%", delay: "0ms", duration: "2200ms", sway: "-28px", rot: "-14deg", size: 28, color: 0 },
  { left: "14%", delay: "160ms", duration: "2450ms", sway: "32px", rot: "16deg", size: 22, color: 2 },
  { left: "21%", delay: "60ms", duration: "2100ms", sway: "-22px", rot: "-10deg", size: 34, color: 1 },
  { left: "27%", delay: "290ms", duration: "2500ms", sway: "24px", rot: "12deg", size: 24, color: 3 },
  { left: "34%", delay: "110ms", duration: "2250ms", sway: "-34px", rot: "-18deg", size: 30, color: 0 },
  { left: "41%", delay: "220ms", duration: "2350ms", sway: "20px", rot: "8deg", size: 26, color: 1 },
  { left: "48%", delay: "40ms", duration: "2050ms", sway: "-18px", rot: "-12deg", size: 36, color: 0 },
  { left: "54%", delay: "340ms", duration: "2400ms", sway: "30px", rot: "18deg", size: 22, color: 2 },
  { left: "60%", delay: "130ms", duration: "2180ms", sway: "-26px", rot: "-15deg", size: 32, color: 3 },
  { left: "67%", delay: "260ms", duration: "2480ms", sway: "28px", rot: "11deg", size: 26, color: 0 },
  { left: "73%", delay: "80ms", duration: "2120ms", sway: "-20px", rot: "-9deg", size: 30, color: 1 },
  { left: "80%", delay: "310ms", duration: "2520ms", sway: "24px", rot: "15deg", size: 24, color: 2 },
  { left: "86%", delay: "150ms", duration: "2280ms", sway: "-30px", rot: "-13deg", size: 34, color: 0 },
  { left: "92%", delay: "240ms", duration: "2380ms", sway: "18px", rot: "10deg", size: 24, color: 3 },
  { left: "18%", delay: "420ms", duration: "2300ms", sway: "26px", rot: "14deg", size: 26, color: 0 },
  { left: "45%", delay: "470ms", duration: "2260ms", sway: "-24px", rot: "-11deg", size: 28, color: 2 },
  { left: "64%", delay: "440ms", duration: "2320ms", sway: "22px", rot: "13deg", size: 30, color: 0 },
  { left: "82%", delay: "500ms", duration: "2360ms", sway: "-26px", rot: "-16deg", size: 25, color: 1 },
];

const BondingCelebration = () => {
  const [celebration, setCelebration] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    const handleCelebrate = (event) => {
      const { title = "Bonded!", subtitle = "" } = event.detail || {};
      if (timerRef.current) clearTimeout(timerRef.current);

      setCelebration({ id: Date.now() + Math.random(), title, subtitle });
      timerRef.current = setTimeout(() => {
        setCelebration(null);
        timerRef.current = null;
      }, 3100);
    };

    window.addEventListener(BOND_CELEBRATE_EVENT, handleCelebrate);
    return () => {
      window.removeEventListener(BOND_CELEBRATE_EVENT, handleCelebrate);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!celebration) return null;

  return (
    <div className="bond-celebration" key={celebration.id}>
      <div className="bond-hearts-layer" aria-hidden="true">
        {PARTICLES.map((p, index) => (
          <svg
            key={index}
            className="bond-flying-heart"
            viewBox="0 0 24 24"
            style={{
              left: p.left,
              width: p.size,
              height: p.size,
              animationDelay: p.delay,
              animationDuration: p.duration,
              "--sway": p.sway,
              "--rot": p.rot,
            }}
          >
            <path
              d="M12 20.4s-7.4-4.7-9.2-9.5a5.1 5.1 0 0 1 9.2-4.4 5.1 5.1 0 0 1 9.2 4.4c-1.8 4.8-9.2 9.5-9.2 9.5Z"
              fill={HEART_COLORS[p.color]}
              stroke="#0f1c2e"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="M7.2 8.4c-.9.5-1.4 1.3-1.5 2.2"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.45"
              strokeLinecap="round"
            />
          </svg>
        ))}
      </div>

      <div className="bond-toast" role="status" aria-live="polite">
        <span className="bond-toast-icon" aria-hidden="true">
          <ReactionIcon type="heart" size={22} />
        </span>
        <span className="bond-toast-copy">
          <strong>{celebration.title}</strong>
          {celebration.subtitle && <span>{celebration.subtitle}</span>}
        </span>
      </div>
    </div>
  );
};

export default BondingCelebration;
