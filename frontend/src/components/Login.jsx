import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import Brand from "./Brand";
import HeroBlob from "./HeroBlob";
import PasswordInput from "./PasswordInput";
import { setupKeysOnAuth } from "../crypto/e2eeManager";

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
      .then((response) => parseJsonSafe(response))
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
      const data = await parseJsonSafe(response);
      if (data?.authtoken) {
        localStorage.setItem("token", data.authtoken);
        const profileResponse = await fetch(`${API_BASE_URL}/api/auth/getuser`, {
          headers: { "auth-token": data.authtoken },
        });
        const profile = await parseJsonSafe(profileResponse);
        if (!profileResponse.ok || !profile?.user) {
          throw new Error("Your account is signed in, but we couldn’t load your profile. Please try again.");
        }
        try {
          await setupKeysOnAuth({
            userId: profile.user._id,
            password: credentials.password,
            token: data.authtoken,
          });
        } catch {
          // Network errors must not create fresh keys or block login
        }
        setUser(profile);
        navigate("/feed");
      } else {
        localStorage.removeItem("token");
        setError(getFriendlyApiError(response, data, "Those details didn’t work"));
      }
    } catch (submitError) {
      localStorage.removeItem("token");
      const connectionHelp = "Check that the deployed API is awake and try again.";
      setError(
        submitError.message === "Failed to fetch"
          ? `Can’t reach the S+ve server. ${connectionHelp}`
          : submitError.message || "We couldn’t connect just now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-shell">
      <div className="auth-container">
        <section className="auth-showcase">
          <Brand />
          <div className="auth-headline">
            <h1>
              Your people are right<br />
              where you <span className="hero-highlight">left them.</span>
            </h1>
          </div>
          <HeroBlob />
        </section>

        <section className="auth-card-wrap">
          <div className="auth-card">
            <Link className="auth-back" to="/">← Back to S+ve</Link>
            <h2>Welcome back</h2>
            <p className="auth-subtitle">Log in and settle back in.</p>

            <form className="auth-form" onSubmit={handleSubmit}>
              <label className="form-field" htmlFor="username">
                Username
                <input
                  autoComplete="username"
                  type="text"
                  id="username"
                  name="username"
                  placeholder="Enter your username"
                  required
                  value={credentials.username}
                  onChange={(event) => setCredentials({ ...credentials, username: event.target.value })}
                />
              </label>

              <div className="form-field">
                <label htmlFor="password">Password</label>
                <PasswordInput
                  id="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={credentials.password}
                  onChange={(event) => setCredentials({ ...credentials, password: event.target.value })}
                />
              </div>

              <button className="button-primary" type="submit" disabled={submitting}>
                {submitting ? "Logging in…" : "Log in"} <span aria-hidden="true">→</span>
              </button>
            </form>

            {error && <div className="errorbox" role="alert">{error}</div>}
            <p className="auth-switch">
              New around here? <Link to="/signup">Create an account</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
};

export default Login;
