import React, { useState } from "react";
import Nav from "./Nav";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { API_BASE_URL } from "../config/api";

const AddPost = () => {
  const { user } = useAuth();
  const [caption, setCaption] = useState("");
  const [image, setImage] = useState("");
  const [preview, setPreview] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const username = user?.user?.username || "";

  const onChangeImg = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    setImage("");
    setUploading(true);
    setError("");
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("upload_preset", "s+ve_posts");
      data.append("cloud_name", "danmv4rdq");
      const response = await fetch("https://api.cloudinary.com/v1_1/danmv4rdq/image/upload", { method: "POST", body: data });
      const uploaded = await response.json();
      if (!response.ok || !uploaded.secure_url) throw new Error("That image couldn’t be uploaded. Try another one.");
      setImage(uploaded.secure_url);
    } catch (uploadError) {
      setError(uploadError.message || "That image couldn’t be uploaded. Please try again.");
      setPreview("");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!image || uploading) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE_URL}/addpost`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, caption, image }),
      });
      if (!response.ok) throw new Error("Your post didn’t go through. Please try again.");
      navigate("/feed");
    } catch (submitError) {
      setError(submitError.message || "Your post didn’t go through. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="app-shell">
      <Nav />
      <main className="create-page">
        <div className="create-wrap">
          <header className="create-heading"><div className="feed-eyebrow">Pass the good along</div><h1>Share a moment</h1><p>Post something that feels like you. Your community is listening.</p></header>
          <div className="create-card">
            <form className="create-form" onSubmit={handleSubmit}>
              <label className="form-field" htmlFor="post-username">Posting as<input id="post-username" type="text" value={username} readOnly /></label>
              <label className="form-field" htmlFor="caption">Your caption<textarea id="caption" name="caption" placeholder="What would you like to share?" required maxLength={500} value={caption} onChange={(event) => setCaption(event.target.value)} /></label>
              <div className="form-hint">A kind thought, a small win, a moment worth keeping…</div>
              <button className="button-primary" type="submit" disabled={!image || uploading || submitting}>{uploading ? "Uploading your photo…" : submitting ? "Sharing…" : "Share with the community"}<span aria-hidden="true">↗</span></button>
              {error && <div className="errorbox" role="alert">{error}</div>}
            </form>
            <div>
              <div className="upload-zone">
                {preview ? <div className="upload-preview-wrap"><img className="upload-preview" src={preview} alt="Preview of your post" /><label className="upload-replace" htmlFor="post-image">Change photo<input id="post-image" type="file" name="image" accept="image/*" onChange={onChangeImg} /></label></div> : (
                  <label htmlFor="post-image"><span className="upload-zone-icon" aria-hidden="true">↥</span><strong>Choose a photo</strong><span>JPG, PNG, or GIF</span><input id="post-image" type="file" name="image" accept="image/*" required onChange={onChangeImg} /></label>
                )}
              </div>
              <div className="create-tip" style={{ marginTop: 13 }}><strong>Make it yours</strong>Your photo and caption will appear together in the community feed.</div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default AddPost;
