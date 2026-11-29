import { createFileRoute } from "@tanstack/react-router";
import { requireAdmin } from "@/lib/guards";
import { FamilyAccountLinksPage } from "@/pages/users/family-account-links";

export const Route = createFileRoute("/app/users/family-links")({
  beforeLoad: () => requireAdmin(),
  component: FamilyAccountLinksPage,
  head: () => ({
    meta: [
      { title: "Family Account Links — Vamsha Vruksha" },
      { name: "description", content: "Manage User account to family-person associations." },
      { name: "robots", content: "noindex" },
    ],
  }),
});
