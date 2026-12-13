import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const Nav = () => {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  if (loading) return <div className="app-nav-wrap"><div className="naverror">Loading your community…</div></div>;

  if (!user) {
    return (
      <div className="app-nav-wrap">
        <nav className="app-nav">
          <Link to="/" className="brand"><span className="brand-mark">+</span><span>S+ve</span></Link>
          <div className="nav-actions"><Link className="nav-login" to="/login">Log in</Link><Link className="button-primary" to="/signup">Join S+ve</Link></div>
        </nav>
      </div>
    );
  }

  const username = user?.user?.username || "friend";
  const email = user?.user?.email;
  const initial = username.charAt(0).toUpperCase();
  const links = [
    ["/feed", "Feed"],
    ["/message", "Public chat"],
    ["/chat", "S+ AI"],
  ];

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  return (
    <div className="app-nav-wrap">
      <nav className="app-nav" aria-label="Main navigation">
        <Link to="/feed" className="brand"><span className="brand-mark">+</span><span>S+ve</span></Link>
        <div className="app-links">
          {links.map(([path, label]) => (
            <Link key={path} to={path} className={location.pathname === path ? "active" : ""}>{label}</Link>
          ))}
        </div>
        <div className="profile-menu">
          <div className="profile-copy"><strong>{username}</strong><span>{email}</span></div>
          <div className="profile-avatar" aria-label={`${username}'s profile`}>{initial}</div>
          <button className="logout-button" onClick={handleLogout}>Log out</button>
        </div>
      </nav>
    </div>
  );
};

export default Nav;
