
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContactMessagesRoute } from "@/routes/app.contact-messages";
import { api } from "@/lib/api-client";

vi.mock("@/lib/api-client", () => ({
  api: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

const unreadMessage = {
  messageId: "41",
  fullName: "Anita Rao",
  email: "anita@example.com",
  familyGothra: "Kashyapa",
  message: "Please help me update a family record.",
  createdAt: "2026-12-09T10:00:00.000Z",
  readAt: null,
  archivedAt: null,
  updatedAt: null,
  status: "unread" as const,
};

const listResponse = (message: { status: string } = unreadMessage) => ({
  success: true,
  data: {
    messages: [message],
    pagination: {
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    },
    unreadCount: message.status === "unread" ? 1 : 0,
  },
});

describe("Admin Contact Inbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockResolvedValue(listResponse());
  });

  it("renders submitted messages and status filters", async () => {
    render(<ContactMessagesRoute />);

    expect(await screen.findByText("Anita Rao")).toBeInTheDocument();
    expect(screen.getByText("anita@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unread" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archived" })).toBeInTheDocument();
  });

  it("loads message details and marks an unread message as read", async () => {
    const readMessage = {
      ...unreadMessage,
      readAt: "2026-12-09T11:00:00.000Z",
      status: "read" as const,
    };

    vi.mocked(api.get)
      .mockResolvedValueOnce(listResponse())
      .mockResolvedValueOnce({
        success: true,
        data: { contactMessage: unreadMessage },
      })
      .mockResolvedValueOnce(listResponse(readMessage));

    vi.mocked(api.patch).mockResolvedValue({
      success: true,
      data: { contactMessage: readMessage },
    });

    render(<ContactMessagesRoute />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Anita Rao/ })
    );

    expect(
      await screen.findByText("Please help me update a family record.")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        "/admin/contact-messages/41/status",
        { status: "read" }
      )
    );

    expect(
      await screen.findByText("Message marked as read.")
    ).toBeInTheDocument();

    expect(window.dispatchEvent).toBeDefined();
  });
});
