import { createFileRoute } from "@tanstack/react-router";

import { ChangePasswordPage } from "@/pages/account/change-password";
import { useAppSession } from "@/lib/app-session-context";

function ChangePasswordRoute() {
  const { session } = useAppSession();

  return <ChangePasswordPage session={session} />;
}

export const Route = createFileRoute("/app/change-password")({
  component: ChangePasswordRoute,
  head: () => ({
    meta: [
      { title: "Change Password — Vamsha Vruksha" },
      {
        name: "description",
        content: "Securely update your account password.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
});
