import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL } from "../config/api";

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
      const data = await response.json();
      if (data?.success && data?.authtoken) {
        localStorage.setItem("token", data.authtoken);
        const profileResponse = await fetch(`${API_BASE_URL}/api/auth/getuser`, { headers: { "auth-token": data.authtoken } });
        const profile = await profileResponse.json();
        if (!profileResponse.ok || !profile?.user) throw new Error("Your account was created, but we couldn’t load your profile. Please try logging in.");
        setUser(profile);
        navigate("/feed");
      } else {
        setError(data?.error || "We couldn’t create your account. Please check your details.");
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
        <div className="auth-art-content"><div className="eyebrow">A fresh start, a friendly place</div><h1>There’s room for you here.</h1><p>Bring your full self, meet thoughtful people, and add a little more good to your day.</p></div>
        <div className="auth-art-quote">“Small moments make a community.”</div>
      </section>
      <section className="auth-panel">
        <div className="auth-box">
          <Link className="auth-back" to="/">← Back to S+ve</Link>
          <h2>Come on in</h2>
          <p className="auth-subtitle">Create your account and find your people.</p>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="form-field" htmlFor="username">Username<input autoComplete="username" type="text" id="username" name="username" placeholder="Choose a username" required value={credentials.username} onChange={onChange} /></label>
            <label className="form-field" htmlFor="email">Email address<input autoComplete="email" type="email" id="email" name="email" placeholder="you@example.com" required value={credentials.email} onChange={onChange} /></label>
            <label className="form-field" htmlFor="password">Password<input autoComplete="new-password" type="password" id="password" name="password" placeholder="Create a password" required value={credentials.password} onChange={onChange} /></label>
            <button className="button-primary" type="submit" disabled={submitting}>{submitting ? "Creating your account…" : "Create account"}<span aria-hidden="true">↗</span></button>
          </form>
          {error && <div className="errorbox" role="alert">{error}</div>}
          <p className="auth-switch">Already part of the community? <Link to="/login">Log in</Link></p>
        </div>
      </section>
    </main>
  );
};

export default SignUp;
