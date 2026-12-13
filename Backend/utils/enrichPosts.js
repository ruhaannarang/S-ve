const User = require("../models/user");

const enrichPostsWithProfilePics = async (posts) => {
  const list = Array.isArray(posts) ? posts : [posts];
  const usernames = new Set();

  for (const post of list) {
    if (post?.username) usernames.add(post.username);
    if (Array.isArray(post?.comments)) {
      for (const comment of post.comments) {
        if (comment?.username) usernames.add(comment.username);
      }
    }
  }

  if (usernames.size === 0) {
    return Array.isArray(posts) ? list : list[0];
  }

  const users = await User.find({ username: { $in: Array.from(usernames) } })
    .select("username profilePic")
    .lean();
  const picByUsername = new Map(users.map((u) => [u.username, u.profilePic || ""]));

  const enriched = list.map((post) => {
    const plain = typeof post.toObject === "function" ? post.toObject() : { ...post };
    plain.authorProfilePic = picByUsername.get(plain.username) || "";
    if (Array.isArray(plain.comments)) {
      plain.comments = plain.comments.map((comment) => ({
        ...comment,
        profilePic: picByUsername.get(comment.username) || "",
      }));
    }
    return plain;
  });

  return Array.isArray(posts) ? enriched : enriched[0];
};

module.exports = enrichPostsWithProfilePics;
