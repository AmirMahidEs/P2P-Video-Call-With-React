import HomePage from "../pages/HomePage";
import CallPage from "../pages/CallPage";
import PreCallPage from "../pages/PreCallPage";
import WebRTCLabPage from "../pages/WebRTCLabPage";
import NotFoundPage from "../pages/NotFoundPage";
import RealtimeTestPage from "../pages/RealtimeTestPage";
import SignalingLabPage from "@/pages/SignalingLabPage";

import CallLayout from "./layouts/CallLayout";
import CallRouteGuard from "../features/call/components/CallRouteGuard";
import { CallProvider } from "../features/call/providers/CallProvider";

const routes = [
  {
    path: "/",
    element: <HomePage />,
  },
  {
    path: "/webrtc-lab",
    element: <WebRTCLabPage />,
  },
  {
    path: "/realtime-test",
    element: <RealtimeTestPage />,
  },
  {
    path: "/signaling-lab",
    element: (
      <CallProvider>
        <SignalingLabPage />
      </CallProvider>
    ),
  },
  {
    element: <CallLayout />,
    children: [
      {
        path: "pre-call",
        element: <PreCallPage />,
      },
      {
        element: <CallRouteGuard />,
        children: [
          {
            path: "call",
            element: <CallPage />,
          },
        ],
      },
    ],
  },
  {
    path: "*",
    element: <NotFoundPage />,
  },
];

export default routes;
