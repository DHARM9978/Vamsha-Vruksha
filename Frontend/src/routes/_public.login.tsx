import { createFileRoute } from "@tanstack/react-router";
import { LoginPage } from "@/pages/auth/login";

export const Route = createFileRoute("/_public/login")({
  component: LoginPage,
  head: () => ({
    meta: [
      { title: "Sign in — Vamsha Vruksha" },
      {
        name: "description",
        content:
          "Sign in to your Vamsha Vruksha account using your registered email or mobile number.",
      },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Sign in — Vamsha Vruksha" },
      { property: "og:description", content: "Securely access your family records and account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});
