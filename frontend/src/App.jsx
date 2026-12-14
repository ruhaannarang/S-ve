import "./App.css";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import Home from "./components/Home";
import Message from "./components/Message";
import SignUp from "./components/SignUp";
import Login from "./components/Login";
import Feed from "./components/Feed";
import AddPost from "./components/AddPost";
import AiChat from "./components/AiChat";
import Bonds from "./components/Bonds";
import Profile from "./components/Profile";
import Notifications from "./components/Notifications";
import Messages from "./components/Messages";
import BondingCelebration from "./components/BondingCelebration";

function App() {
  const router = createBrowserRouter([
    { path: "/", element: <Home /> },
    { path: "/home", element: <Home /> },
    { path: "/signup", element: <SignUp /> },
    { path: "/login", element: <Login /> },
    { path: "/feed", element: <Feed /> },
    { path: "/addpost", element: <AddPost /> },
    { path: "/chat", element: <AiChat /> },
    { path: "/message", element: <Message /> },
    { path: "/messages", element: <Messages /> },
    { path: "/messages/:peerId", element: <Messages /> },
    { path: "/bonds", element: <Bonds /> },
    { path: "/profile", element: <Profile /> },
    { path: "/profile/:username", element: <Profile /> },
    { path: "/notifications", element: <Notifications /> },
  ]);

  return (
    <>
      <RouterProvider router={router} />
      <BondingCelebration />
    </>
  );
}

export default App;
