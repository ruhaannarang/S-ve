const CLOUDINARY_URL = "https://api.cloudinary.com/v1_1/danmv4rdq/image/upload";
const UPLOAD_PRESET = "s+ve_posts";
const CLOUD_NAME = "danmv4rdq";

export const uploadImageToCloudinary = async (file) => {
  const data = new FormData();
  data.append("file", file);
  data.append("upload_preset", UPLOAD_PRESET);
  data.append("cloud_name", CLOUD_NAME);

  const response = await fetch(CLOUDINARY_URL, {
    method: "POST",
    body: data,
  });
  const uploaded = await response.json();
  if (!response.ok || !uploaded.secure_url) {
    throw new Error("That image couldn’t be uploaded. Try another one.");
  }
  return uploaded.secure_url;
};
