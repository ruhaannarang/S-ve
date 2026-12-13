import React from "react";
import { Link } from "react-router-dom";

const Brand = ({ to = "/" }) => (
  <Link to={to} className="brand" aria-label="S+ve Social Positive home">
    <img className="brand-mark" src="/sve.svg" alt="" />
    <span className="brand-copy">
      <strong>S+ve</strong>
      <span>Social Positive</span>
    </span>
  </Link>
);

export default Brand;
