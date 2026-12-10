
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContactPage } from "@/pages/public/contact";
import { api } from "@/lib/api-client";
import { toast } from "sonner";

vi.mock("@/lib/api-client", () => ({
  api: {
    post: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

function fillValidContactForm() {
  fireEvent.change(screen.getByPlaceholderText("Your name"), {
    target: { value: "Anita Rao" },
  });

  fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
    target: { value: "anita@example.com" },
  });

  fireEvent.change(screen.getByPlaceholderText("How can we help?"), {
    target: { value: "Please help me update a family record." },
  });
}

describe("Public Contact Form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("submits the contact message and displays the saved reference ID", async () => {
    vi.mocked(api.post).mockResolvedValue({
      success: true,
      data: { messageId: "42" },
    });

    render(<ContactPage />);

    fillValidContactForm();

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        "/contact",
        {
          fullName: "Anita Rao",
          email: "anita@example.com",
          familyGothra: "",
          message: "Please help me update a family record.",
        },
        { auth: false },
      );
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your message is saved. Reference ID: 42",
    );

    expect(toast.success).toHaveBeenCalledWith(
      "Message saved successfully",
      {
        description:
          "Your message has been stored. Reference ID: 42.",
      },
    );
  });

  it("does not submit invalid contact form data", async () => {
    render(<ContactPage />);

    fireEvent.change(screen.getByPlaceholderText("Your name"), {
      target: { value: "A" },
    });

    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: "invalid-email" },
    });

    fireEvent.change(screen.getByPlaceholderText("How can we help?"), {
      target: { value: "Short" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("Enter your full name")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email")).toBeInTheDocument();
    expect(
      screen.getByText("Tell us a little more (at least 10 characters)"),
    ).toBeInTheDocument();

    expect(api.post).not.toHaveBeenCalled();
  });

  it("shows an error when the backend rejects the submission", async () => {
    vi.mocked(api.post).mockRejectedValue(
      new Error("Unable to save contact message."),
    );

    render(<ContactPage />);

    fillValidContactForm();

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Unable to save contact message.",
      );
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
