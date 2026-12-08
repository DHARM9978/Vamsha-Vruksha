import { createFileRoute } from "@tanstack/react-router";

import { ProfilePage } from "@/pages/account/profile";
import { useAppSession } from "@/lib/app-session-context";

export const Route = createFileRoute("/app/profile")({
  component: ProfileRoute,
  head: () => ({
    meta: [
      { title: "Profile — Vamsha Vruksha" },
      {
        name: "description",
        content: "Manage your account profile and contact details.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
});

function ProfileRoute() {
  const { session, setSession } = useAppSession();

  return <ProfilePage session={session} onSessionChange={setSession} />;
}
