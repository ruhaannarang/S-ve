import React from "react";

const Avatar = ({ src, name = "S", className = "" }) => {
  const initial = (name || "S").charAt(0).toUpperCase();

  if (src) {
    return <img src={src} alt={`${name}'s avatar`} className={`avatar-img ${className}`.trim()} />;
  }

  return <span aria-hidden="true">{initial}</span>;
};

export default Avatar;
