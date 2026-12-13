import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL } from "../config/api";

const Login = () => {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [credentials, setCredentials] = useState({ username: "", password: "" });
  const navigate = useNavigate();
  const { setUser } = useAuth();

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) return;
    fetch(`${API_BASE_URL}/api/auth/getuser`, { headers: { "auth-token": token } })
      .then((response) => response.json())
      .then((data) => {
        if (data?.success && data?.user) navigate("/feed", { replace: true });
        else localStorage.removeItem("token");
      })
      .catch(() => localStorage.removeItem("token"));
  }, [navigate]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      const data = await response.json();
      if (data?.authtoken) {
        localStorage.setItem("token", data.authtoken);
        const profileResponse = await fetch(`${API_BASE_URL}/api/auth/getuser`, { headers: { "auth-token": data.authtoken } });
        const profile = await profileResponse.json();
        if (!profileResponse.ok || !profile?.user) throw new Error("Your account is signed in, but we couldn’t load your profile. Please try again.");
        setUser(profile);
        navigate("/feed");
      } else {
        localStorage.removeItem("token");
        setError(data?.error || "Those details didn’t work. Please try again.");
      }
    } catch (submitError) {
      localStorage.removeItem("token");
      const connectionHelp = "Check that the deployed API is awake and try again.";
      setError(submitError.message === "Failed to fetch"
        ? `Can’t reach the S+ve server. ${connectionHelp}`
        : submitError.message || "We couldn’t connect just now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-art">
        <Link to="/" className="brand"><span className="brand-mark">+</span><span>S+ve</span></Link>
        <div className="auth-art-content"><div className="eyebrow">Good to see you again</div><h1>Your people are right where you left them.</h1><p>Pick up the conversations, ideas, and little moments that make this feel like your corner.</p></div>
        <div className="auth-art-quote">“Being yourself is your biggest social strength.”</div>
      </section>
      <section className="auth-panel">
        <div className="auth-box">
          <Link className="auth-back" to="/">← Back to S+ve</Link>
          <h2>Welcome back</h2>
          <p className="auth-subtitle">Log in and settle back in.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="form-field" htmlFor="username">Username<input autoComplete="username" type="text" id="username" name="username" placeholder="Your username" required value={credentials.username} onChange={(event) => setCredentials({ ...credentials, username: event.target.value })} /></label>
            <label className="form-field" htmlFor="password">Password<input autoComplete="current-password" type="password" id="password" name="password" placeholder="Your password" required value={credentials.password} onChange={(event) => setCredentials({ ...credentials, password: event.target.value })} /></label>
            <button className="button-primary" type="submit" disabled={submitting}>{submitting ? "Logging in…" : "Log in"}<span aria-hidden="true">↗</span></button>
          </form>
          {error && <div className="errorbox" role="alert">{error}</div>}
          <p className="auth-switch">New around here? <Link to="/signup">Create an account</Link></p>
        </div>
      </section>
    </main>
  );
};

export default Login;
