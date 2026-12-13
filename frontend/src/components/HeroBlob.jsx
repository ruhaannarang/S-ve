import React from "react";
import frontPagePhoto from "../assets/front_page_photo.png";

const HeroBlob = () => (
  <div className="hero-blob">
    <span className="hero-sun" aria-hidden="true" />
    <svg className="hero-sparkle sparkle-coral" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 1.5 14.7 9.3 22.5 12l-7.8 2.7L12 22.5l-2.7-7.8L1.5 12l7.8-2.7Z" fill="#f39c86" />
    </svg>
    <svg className="hero-sparkle sparkle-aqua" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 1.5 14.7 9.3 22.5 12l-7.8 2.7L12 22.5l-2.7-7.8L1.5 12l7.8-2.7Z"
        fill="#8be2ff"
        stroke="#0f1c2e"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
    <img
      className="hero-illustration"
      src={frontPagePhoto}
      alt="A person relaxing on a sofa with their cat"
    />
  </div>
);

export default HeroBlob;
