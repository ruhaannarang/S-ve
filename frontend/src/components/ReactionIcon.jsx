import React from "react";

const ReactionIcon = ({ type = "heart", size = 18, className = "" }) => {
  const style = { width: size, height: size, display: "block", flexShrink: 0 };

  switch (type) {
    case "heart":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <path
            d="M12 20.4s-7.4-4.7-9.2-9.5a5.1 5.1 0 0 1 9.2-4.4 5.1 5.1 0 0 1 9.2 4.4c-1.8 4.8-9.2 9.5-9.2 9.5Z"
            fill="#ff8f82"
            stroke="#0f1c2e"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path
            d="M7.2 8.4c-.9.5-1.4 1.3-1.5 2.2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case "react-outline":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <path
            d="M12 20.2s-7.2-4.5-9-9.2A5 5 0 0 1 12 6.7 5 5 0 0 1 21 11c-1.8 4.7-9 9.2-9 9.2Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "laugh":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.4" fill="#ffea85" stroke="#0f1c2e" strokeWidth="1.65" />
          <path
            d="M6.8 9.2 9.5 10.6 6.8 11.9M17.2 9.2l-2.7 1.4 2.7 1.3"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M7.8 14.1h8.4a4.4 4.4 0 0 1-8.4 0Z"
            fill="#0f1c2e"
            stroke="#0f1c2e"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path d="M9.8 16.9a2.8 2.8 0 0 0 4.4 0c-.6-.6-1.4-.9-2.2-.9s-1.6.3-2.2.9Z" fill="#ff8f82" />
        </svg>
      );

    case "amazed":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.4" fill="#ffea85" stroke="#0f1c2e" strokeWidth="1.65" />
          <path
            d="m8.3 6.9.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Zm7.4 0 .8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z"
            fill="#9cebff"
            stroke="#0f1c2e"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path
            d="M9.2 15.6c.8 1.3 4.8 1.3 5.6 0"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );

    case "shocked":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.4" fill="#b8f1ff" stroke="#0f1c2e" strokeWidth="1.65" />
          <path
            d="M7.2 7.5c.9-.7 2-.8 2.8-.3M16.8 7.5c-.9-.7-2-.8-2.8-.3"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <circle cx="8.9" cy="10.6" r="1.35" fill="#0f1c2e" />
          <circle cx="15.1" cy="10.6" r="1.35" fill="#0f1c2e" />
          <ellipse cx="12" cy="16" rx="2.1" ry="2.6" fill="#ffffff" stroke="#0f1c2e" strokeWidth="1.6" />
        </svg>
      );

    case "care":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="12" cy="11.2" r="8.8" fill="#ffd8cc" stroke="#0f1c2e" strokeWidth="1.65" />
          <path
            d="M7.7 10.3c.5-.8 1.5-.8 2 0M14.3 10.3c.5-.8 1.5-.8 2 0"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d="M10.1 13.4c.8.8 3 .8 3.8 0"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M12 21.3s-3.7-2.3-4.6-4.7a2.5 2.5 0 0 1 4.6-2.1 2.5 2.5 0 0 1 4.6 2.1c-.9 2.4-4.6 4.7-4.6 4.7Z"
            fill="#ff8f82"
            stroke="#0f1c2e"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "celebrate":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <path
            d="m4.2 19.8 3.7-9.7 6 6-9.7 3.7Z"
            fill="#9cebff"
            stroke="#0f1c2e"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path
            d="m13 8.5 2-3.3M16.2 11.4l3.5-.6M15.4 14.7l2.6 1.7"
            fill="none"
            stroke="#0f1c2e"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <circle cx="17.8" cy="5.5" r="1.7" fill="#ffea85" stroke="#0f1c2e" strokeWidth="1.2" />
          <circle cx="11.2" cy="4.4" r="1.4" fill="#ff8f82" stroke="#0f1c2e" strokeWidth="1.15" />
          <circle cx="19.6" cy="14.5" r="1.4" fill="#ffea85" stroke="#0f1c2e" strokeWidth="1.15" />
        </svg>
      );

    case "comment":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <path
            d="M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4.5 3.2V18H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"
            fill="#d7f5ff"
            stroke="#0f1c2e"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <path d="M8 10.5h8M8 13.8h5" stroke="#0f1c2e" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );

    case "bond_request":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="9" cy="8.5" r="3" fill="#ffd8cc" stroke="#0f1c2e" strokeWidth="1.6" />
          <path
            d="M3.5 19a5.5 5.5 0 0 1 11 0"
            fill="#ffd8cc"
            stroke="#0f1c2e"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path d="M18 8v6M15 11h6" stroke="#0f1c2e" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );

    case "bond_accepted":
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <path
            d="M12 2.5 14.3 9l6.7 2.4-6.7 2.4L12 20.5l-2.3-6.7L3 11.4 9.7 9Z"
            fill="#ffea85"
            stroke="#0f1c2e"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 24 24" style={style} className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="8" fill="#9cebff" stroke="#0f1c2e" strokeWidth="1.6" />
        </svg>
      );
  }
};

export default ReactionIcon;
