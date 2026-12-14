import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL, getFriendlyApiError, parseJsonSafe } from "../config/api";
import Brand from "./Brand";
import HeroBlob from "./HeroBlob";
import PasswordInput from "./PasswordInput";
import { setupKeysOnAuth } from "../crypto/e2eeManager";

const SignUp = () => {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [credentials, setCredentials] = useState({ username: "", email: "", password: "" });
  const navigate = useNavigate();
  const { setUser } = useAuth();

  const onChange = (event) => setCredentials({ ...credentials, [event.target.name]: event.target.value });

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/createuser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      const data = await parseJsonSafe(response);
      if (data?.success && data?.authtoken) {
        localStorage.setItem("token", data.authtoken);
        const profileResponse = await fetch(`${API_BASE_URL}/api/auth/getuser`, {
          headers: { "auth-token": data.authtoken },
        });
        const profile = await parseJsonSafe(profileResponse);
        if (!profileResponse.ok || !profile?.user) {
          throw new Error("Your account was created, but we couldn’t load your profile. Please try logging in.");
        }
        try {
          await setupKeysOnAuth({
            userId: profile.user._id,
            password: credentials.password,
            token: data.authtoken,
          });
        } catch {
          // Network errors must not create fresh keys or block signup
        }
        setUser(profile);
        navigate("/feed");
      } else {
        setError(getFriendlyApiError(response, data, "We couldn’t create your account"));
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
              There’s room for<br />
              <span className="hero-highlight">you here.</span>
            </h1>
          </div>
          <HeroBlob />
        </section>

        <section className="auth-card-wrap">
          <div className="auth-card">
            <Link className="auth-back" to="/">← Back to S+ve</Link>
            <h2>Come on in</h2>
            <p className="auth-subtitle">Create your account and find your people.</p>

            <form className="auth-form" onSubmit={handleSubmit}>
              <label className="form-field" htmlFor="username">
                Username
                <input
                  autoComplete="username"
                  type="text"
                  id="username"
                  name="username"
                  placeholder="Choose a username"
                  required
                  value={credentials.username}
                  onChange={onChange}
                />
              </label>

              <label className="form-field" htmlFor="email">
                Email address
                <input
                  autoComplete="email"
                  type="email"
                  id="email"
                  name="email"
                  placeholder="you@example.com"
                  required
                  value={credentials.email}
                  onChange={onChange}
                />
              </label>

              <div className="form-field">
                <label htmlFor="password">Password</label>
                <PasswordInput
                  id="password"
                  autoComplete="new-password"
                  placeholder="Create a password"
                  value={credentials.password}
                  onChange={onChange}
                />
              </div>

              <button className="button-primary" type="submit" disabled={submitting}>
                {submitting ? "Creating your account…" : "Create account"} <span aria-hidden="true">→</span>
              </button>
            </form>

            {error && <div className="errorbox" role="alert">{error}</div>}
            <p className="auth-switch">
              Already part of the community? <Link to="/login">Log in</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
};

export default SignUp;
