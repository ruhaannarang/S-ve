const jwt = require("jsonwebtoken");

const verifyToken = (token) => {
  if (!token) return null;
  try {
    const data = jwt.verify(token, process.env.JWT_SECRET);
    return data?.user || null;
  } catch {
    return null;
  }
};

const fetchuser = (req, res, next) => {
  const user = verifyToken(req.header("auth-token"));
  if (!user) {
    return res.status(401).json({ error: "Please authenticate using a valid token" });
  }
  req.user = user;
  return next();
};

fetchuser.getOptionalUserId = (req) => verifyToken(req.header("auth-token"))?.id || null;

module.exports = fetchuser;
