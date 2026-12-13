import React from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import frontPagePhoto from "../assets/front_page_photo.png";
import Brand from "./Brand";

const MARQUEE_ITEMS = [
  "Share a little joy",
  "Meet good humans",
  "Keep it kind",
  "Make space for you",
];

const HERO_PILLARS = [
  {
    tone: "yellow",
    title: "Share what matters",
    body: "Post the things you care about.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20.5s-7-4.5-9-9a5.2 5.2 0 0 1 9-4.7A5.2 5.2 0 0 1 21 11.5c-2 4.5-9 9-9 9Z" />
      </svg>
    ),
  },
  {
    tone: "peach",
    title: "Meet kind people",
    body: "Find a community that feels like yours.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="8.5" r="3" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
        <circle cx="17" cy="9.5" r="2.3" />
        <path d="M15.8 14.3a4.3 4.3 0 0 1 4.7 4.2" />
      </svg>
    ),
  },
  {
    tone: "aqua",
    title: "Better conversations",
    body: "Make room to listen and reply with care.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4.5 3.5V18H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z" />
        <path d="M8 10.5h8M8 13.8h5" />
      </svg>
    ),
  },
];

const Home = () => {
  const { user, loading } = useAuth();

  if (loading) return <div className="homepage-loading">Getting your corner ready…</div>;
  if (user) return <Navigate to="/feed" replace />;

  return (
    <main className="homepage">
      <div className="public-nav-shell">
        <header className="public-nav">
          <Brand />
          <nav className="public-nav-links" aria-label="Main navigation">
            <a href="#why-sve">Why S+ve</a>
            <a href="#community">Our community</a>
          </nav>
          <div className="nav-actions">
            <Link className="nav-login" to="/login">Log in</Link>
            <Link className="button-primary" to="/signup">Join S+ve</Link>
          </div>
        </header>
      </div>

      <section className="hero" id="community">
        <div className="hero-copy">
          <h1>
            Your people.<br />
            Your kind of<br />
            <span className="hero-highlight">positive.</span>
          </h1>
          <p className="hero-description">
            A softer corner of the internet to share what matters, meet kind people, and make room for better conversations.
          </p>
          <div className="hero-actions">
            <Link className="button-primary" to="/signup">
              Find your people <span aria-hidden="true">→</span>
            </Link>
            <Link className="button-outline" to="/login">I have an account</Link>
          </div>
        </div>

        <div className="hero-art">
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
        </div>
      </section>

      <section className="hero-pillars" aria-label="What S+ve is about">
        {HERO_PILLARS.map((item) => (
          <article className="pillar-card" key={item.title}>
            <div className={`pillar-icon ${item.tone}`} aria-hidden="true">
              {item.icon}
            </div>
            <div>
              <h2>{item.title}</h2>
              <p>{item.body}</p>
            </div>
          </article>
        ))}
      </section>

      <div className="marquee" aria-hidden="true">
        <div className="marquee-inner">
          {[0, 1].map((trackIndex) => (
            <div className="marquee-group" key={trackIndex}>
              {[0, 1, 2].map((repeatIndex) =>
                MARQUEE_ITEMS.map((item) => (
                  <span key={`${trackIndex}-${repeatIndex}-${item}`}>
                    <b>✳</b> {item}
                  </span>
                )),
              )}
            </div>
          ))}
        </div>
      </div>

      <section className="intro-section" id="why-sve">
        <div className="intro-split">
          <div className="section-heading">
            <h2>More connection.<br />Less keeping up.</h2>
            <p>Social should feel social again. S+ve makes it easy to share, chat, and find a friendly voice when you need one.</p>
          </div>

          <div className="intro-list">
            <article className="intro-item">
              <span className="intro-tag">Feed</span>
              <div>
                <h3>A feed with feeling</h3>
                <p>Post a moment, a photo, or something that made your day a little brighter — without chasing likes.</p>
              </div>
            </article>
            <article className="intro-item">
              <span className="intro-tag">Chat</span>
              <div>
                <h3>People, in real time</h3>
                <p>Drop into the public chat and talk directly with whoever is around.</p>
              </div>
            </article>
            <article className="intro-item">
              <span className="intro-tag">S+ AI</span>
              <div>
                <h3>A helpful sidekick</h3>
                <p>Talk things through with S+ AI whenever you want a second perspective.</p>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="home-cta">
        <div>
          <h2>Make a little space for good.</h2>
          <p>Your next favorite corner of the internet is waiting.</p>
        </div>
        <Link to="/signup" className="button-light">Join the community</Link>
      </section>

      <footer className="home-footer">
        <span>© S+ve · Social positive</span>
        <span>Built for the good stuff.</span>
      </footer>
    </main>
  );
};

export default Home;
