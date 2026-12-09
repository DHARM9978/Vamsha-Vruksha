
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { api, type ApiResponse } from "@/lib/api-client";

export const Route = createFileRoute("/app/contact-messages")({
  beforeLoad: ({ context }) => {
    if (context.session.role !== "admin") throw redirect({ to: "/app" });
  },
  component: ContactMessagesRoute,
  head: () => ({
    meta: [
      { title: "Contact Inbox — Vamsha Vruksha" },
      {
        name: "description",
        content: "Review and manage messages submitted through the public contact form.",
      },
    ],
  }),
});

type MessageStatus = "unread" | "read" | "archived";
type MessageFilter = "all" | MessageStatus;

interface ContactMessage {
  messageId: string;
  fullName: string;
  email: string;
  familyGothra: string | null;
  message: string;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
  status: MessageStatus;
}

interface ContactMessageListData {
  messages: ContactMessage[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  unreadCount: number;
}

interface ContactMessageDetailData {
  contactMessage: ContactMessage;
}

const FILTERS: { value: MessageFilter; label: string }[] = [
  { value: "all", label: "All messages" },
  { value: "unread", label: "Unread" },
  { value: "read", label: "Read" },
  { value: "archived", label: "Archived" },
];

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

export function ContactMessagesRoute() {
  const [filter, setFilter] = useState<MessageFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ContactMessageListData | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<ContactMessage | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const query = new URLSearchParams({
        page: String(page),
        pageSize: "20",
        status: filter,
      });

      if (search) query.set("search", search);

      const response = await api.get<ApiResponse<ContactMessageListData>>(
        `/admin/contact-messages?${query.toString()}`,
      );

      if (!response.success || !response.data) {
        throw new Error(response.message || "Unable to load contact messages.");
      }

      setData(response.data);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to load contact messages.",
      );
    } finally {
      setLoading(false);
    }
  }, [filter, page, search]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  async function openMessage(messageId: string) {
    setDetailLoading(true);
    setSelectedMessage(null);
    setError("");

    try {
      const response = await api.get<ApiResponse<ContactMessageDetailData>>(
        `/admin/contact-messages/${encodeURIComponent(messageId)}`,
      );

      if (!response.success || !response.data?.contactMessage) {
        throw new Error(response.message || "Unable to load this contact message.");
      }

      setSelectedMessage(response.data.contactMessage);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to load this contact message.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  async function updateStatus(status: "read" | "archived" | "active") {
    if (!selectedMessage || updating) return;

    setUpdating(true);
    setError("");
    setNotice("");

    try {
      const response = await api.patch<ApiResponse<ContactMessageDetailData>>(
        `/admin/contact-messages/${encodeURIComponent(selectedMessage.messageId)}/status`,
        { status },
      );

      if (!response.success || !response.data?.contactMessage) {
        throw new Error(response.message || "Unable to update the contact message.");
      }

      setSelectedMessage(response.data.contactMessage);

      setNotice(
        status === "read"
          ? "Message marked as read."
          : status === "archived"
            ? "Message archived."
            : "Message restored.",
      );

      window.dispatchEvent(new Event("contact-messages-updated"));
      await loadMessages();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to update the contact message.",
      );
    } finally {
      setUpdating(false);
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  function changeFilter(nextFilter: MessageFilter) {
    setFilter(nextFilter);
    setPage(1);
    setSelectedMessage(null);
  }

  const pagination = data?.pagination;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Contact Inbox</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Messages submitted through the public Contact Form.
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card px-4 py-2 text-sm">
          <span className="text-muted-foreground">Unread </span>
          <strong className="tabular-nums">{data?.unreadCount ?? "—"}</strong>
        </div>
      </div>

      <form onSubmit={submitSearch} className="flex flex-wrap gap-2">
        <label htmlFor="contact-message-search" className="sr-only">
          Search contact messages
        </label>

        <input
          id="contact-message-search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          maxLength={100}
          placeholder="Search name, email, Gothra or message"
          className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />

        <Button type="submit">Search</Button>

        {search && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSearchInput("");
              setSearch("");
              setPage(1);
            }}
          >
            Clear
          </Button>
        )}
      </form>

      <div className="flex flex-wrap gap-2" aria-label="Message status filter">
        {FILTERS.map((item) => (
          <Button
            key={item.value}
            type="button"
            size="sm"
            variant={filter === item.value ? "default" : "outline"}
            aria-pressed={filter === item.value}
            onClick={() => changeFilter(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
        >
          {notice}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]">
        <section
          aria-label="Contact message list"
          className="min-w-0 rounded-xl border border-border bg-card"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-semibold">Submitted messages</h2>
            <span className="text-xs text-muted-foreground">
              {pagination?.total ?? 0} total
            </span>
          </div>

          {loading ? (
            <p
              className="px-4 py-8 text-center text-sm text-muted-foreground"
              role="status"
            >
              Loading messages…
            </p>
          ) : data?.messages.length ? (
            <ul className="divide-y divide-border">
              {data.messages.map((message) => (
                <li key={message.messageId}>
                  <button
                    type="button"
                    onClick={() => void openMessage(message.messageId)}
                    aria-pressed={selectedMessage?.messageId === message.messageId}
                    className={`w-full px-4 py-4 text-left transition-colors hover:bg-accent/50 ${
                      selectedMessage?.messageId === message.messageId
                        ? "bg-accent/60"
                        : ""
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{message.fullName}</span>

                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          message.status === "unread"
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {message.status === "unread"
                          ? "Unread"
                          : message.status === "read"
                            ? "Read"
                            : "Archived"}
                      </span>
                    </span>

                    <span className="mt-1 block truncate text-sm text-muted-foreground">
                      {message.email}
                    </span>

                    <span className="mt-1 block text-xs text-muted-foreground">
                      {message.familyGothra || "Family/Gothra not provided"} ·{" "}
                      {formatDate(message.createdAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-10 text-center">
              <p className="font-medium">No contact messages found</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {search
                  ? "Try a different search term."
                  : "Messages submitted through the Contact Form will appear here."}
              </p>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <span className="text-xs text-muted-foreground">
              Page {pagination?.page ?? page} of{" "}
              {Math.max(1, pagination?.totalPages ?? 1)}
            </span>

            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading || page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                Previous
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  loading || !pagination || page >= pagination.totalPages
                }
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </section>

        <section
          aria-label="Selected contact message"
          className="min-w-0 rounded-xl border border-border bg-card"
        >
          <div className="border-b border-border px-4 py-3">
            <h2 className="font-semibold">Message details</h2>
          </div>

          {detailLoading ? (
            <p
              className="px-4 py-8 text-center text-sm text-muted-foreground"
              role="status"
            >
              Loading message…
            </p>
          ) : selectedMessage ? (
            <div className="space-y-4 p-4">
              <div>
                <h3 className="text-lg font-semibold">
                  {selectedMessage.fullName}
                </h3>

                <a
                  className="text-sm text-primary underline-offset-4 hover:underline"
                  href={`mailto:${selectedMessage.email}`}
                >
                  {selectedMessage.email}
                </a>
              </div>

              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Family / Gothra
                  </dt>
                  <dd className="mt-1">
                    {selectedMessage.familyGothra || "Not provided"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Submitted</dt>
                  <dd className="mt-1">
                    {formatDate(selectedMessage.createdAt)}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Status</dt>
                  <dd className="mt-1 capitalize">{selectedMessage.status}</dd>
                </div>

                {selectedMessage.readAt && (
                  <div>
                    <dt className="text-xs text-muted-foreground">Read</dt>
                    <dd className="mt-1">
                      {formatDate(selectedMessage.readAt)}
                    </dd>
                  </div>
                )}

                {selectedMessage.archivedAt && (
                  <div>
                    <dt className="text-xs text-muted-foreground">Archived</dt>
                    <dd className="mt-1">
                      {formatDate(selectedMessage.archivedAt)}
                    </dd>
                  </div>
                )}
              </dl>

              <div className="rounded-lg bg-muted/40 p-4">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Message
                </h4>

                <p className="whitespace-pre-wrap break-words text-sm leading-6">
                  {selectedMessage.message}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedMessage.status === "unread" && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={updating}
                    onClick={() => void updateStatus("read")}
                  >
                    Mark as read
                  </Button>
                )}

                {selectedMessage.status !== "archived" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={updating}
                    onClick={() => void updateStatus("archived")}
                  >
                    Archive
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={updating}
                    onClick={() => void updateStatus("active")}
                  >
                    Restore
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              Select a message to view its full details and manage its status.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
