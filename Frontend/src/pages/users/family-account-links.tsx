import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Link2,
  Link2Off,
  RefreshCw,
  Search,
  UserPlus,
  Users,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageFade } from "@/components/ui/motion";
import { api, type ApiResponse } from "@/lib/api-client";

type Tab = "unlinked" | "linked" | "new";
type NewAccountMode = "existing" | "create";

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface UnlinkedAccount {
  userId: number;
  userName: string;
  email: string;
  personMatchCount: number;
  matchStatus: "unmatched" | "unique_candidate" | "ambiguous";
}

interface LinkedAccount {
  userId: number;
  userName: string;
  email: string;
  personId: number;
  personName: string;
  familyId: number | null;
  familyName: string | null;
  linkMethod: string;
  linkedAt: string | null;
}

interface PersonCandidate {
  personId: number;
  familyId: number;
  fullName: string;
  fatherName: string | null;
  motherName: string | null;
  familyName: string;
  email: string | null;
  alreadyLinked: boolean;
}

interface ListData<T> {
  accounts?: T[];
  people?: T[];
  pagination?: Pagination;
}

interface RegisterResponse {
  userId: number;
  email: string;
}

interface PendingRegistration {
  userId: number;
  userName: string;
  email: string;
}

export function FamilyAccountLinksPage() {
  const [tab, setTab] = useState<Tab>("unlinked");
  const [newAccountMode, setNewAccountMode] = useState<NewAccountMode>("existing");

  // Unlinked and linked account lists.
  const [search, setSearch] = useState("");
  const [accounts, setAccounts] = useState<UnlinkedAccount[]>([]);
  const [linkedAccounts, setLinkedAccounts] = useState<LinkedAccount[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(false);

  // Existing account selection for the Link New Account tab.
  const [selectedUser, setSelectedUser] = useState<UnlinkedAccount | null>(null);
  const [accountSearch, setAccountSearch] = useState("");
  const [accountSearchResults, setAccountSearchResults] = useState<UnlinkedAccount[]>([]);
  const [accountSearchLoading, setAccountSearchLoading] = useState(false);

  // Family member search and selection.
  const [people, setPeople] = useState<PersonCandidate[]>([]);
  const [selectedPerson, setSelectedPerson] = useState<PersonCandidate | null>(null);
  const [personSearch, setPersonSearch] = useState("");

  // New account registration and OTP verification.
  const [newUserName, setNewUserName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pendingRegistration, setPendingRegistration] = useState<PendingRegistration | null>(null);
  const [registrationOtp, setRegistrationOtp] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [working, setWorking] = useState(false);

  const loadAccounts = useCallback(async () => {
    if (tab === "new") return;

    setLoading(true);
    try {
      const endpoint = tab === "linked"
        ? "/admin/family-links/linked-users"
        : "/admin/family-links/unlinked-users";
      const response = await api.get<ApiResponse<ListData<UnlinkedAccount | LinkedAccount>>>(
        `${endpoint}?page=1&pageSize=50&search=${encodeURIComponent(search.trim())}`,
      );
      const rows = response.data?.accounts ?? [];

      if (tab === "linked") {
        setLinkedAccounts(rows as LinkedAccount[]);
      } else {
        setAccounts(rows as UnlinkedAccount[]);
      }
      setPagination(response.data?.pagination ?? null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load accounts.");
    } finally {
      setLoading(false);
    }
  }, [tab, search]);

  useEffect(() => {
    if (tab !== "new") void loadAccounts();
  }, [loadAccounts, tab]);

  async function searchUnlinkedAccounts() {
    const term = accountSearch.trim();
    if (!term) {
      toast.error("Enter a username or email address to search.");
      return;
    }

    setAccountSearchLoading(true);
    try {
      const response = await api.get<ApiResponse<ListData<UnlinkedAccount>>>(
        `/admin/family-links/unlinked-users?page=1&pageSize=50&search=${encodeURIComponent(term)}`,
      );
      const results = response.data?.accounts ?? [];
      setAccountSearchResults(results);

      if (selectedUser && !results.some(account => account.userId === selectedUser.userId)) {
        setSelectedUser(null);
        setSelectedPerson(null);
        setPeople([]);
      }

      if (results.length === 0) {
        toast.info("No verified, unlinked User accounts matched that search.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not search unlinked accounts.");
    } finally {
      setAccountSearchLoading(false);
    }
  }

  async function searchPeople() {
    if (!selectedUser) {
      toast.error("Select a verified User account first.");
      return;
    }
    if (!personSearch.trim()) {
      toast.error("Enter a name, email, Person ID or Family ID to search.");
      return;
    }

    setWorking(true);
    try {
      const response = await api.get<ApiResponse<ListData<PersonCandidate>>>(
        `/admin/family-links/people?search=${encodeURIComponent(personSearch.trim())}&page=1&pageSize=50`,
      );
      setPeople(response.data?.people ?? []);
      setSelectedPerson(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not search family members.");
    } finally {
      setWorking(false);
    }
  }

  async function linkSelected() {
    if (!selectedUser || !selectedPerson) return;
    if (selectedPerson.alreadyLinked) {
      toast.error("This person is already linked to an account.");
      return;
    }

    const mismatch = (selectedUser.email || "").trim().toLowerCase()
      !== (selectedPerson.email || "").trim().toLowerCase();
    const message = mismatch
      ? `The account email and person email do not match. Confirm that you have verified the identity of ${selectedPerson.fullName}. Continue?`
      : `Link ${selectedUser.userName} to ${selectedPerson.fullName}?`;

    if (!window.confirm(message)) return;

    setWorking(true);
    try {
      await api.post<ApiResponse>("/admin/family-links/link", {
        userId: selectedUser.userId,
        personId: selectedPerson.personId,
        confirmEmailMismatch: mismatch,
      });

      toast.success("User account linked successfully.");
      setSelectedUser(null);
      setSelectedPerson(null);
      setPeople([]);
      setPersonSearch("");
      setAccountSearch("");
      setAccountSearchResults([]);
      setSearch("");
      setTab("linked");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not link this account.");
    } finally {
      setWorking(false);
    }
  }

  async function unlinkAccount(account: LinkedAccount) {
    const confirmed = window.confirm(
      `Unlink ${account.userName} from ${account.personName} (${account.familyName ?? "Family"})? Their family access will be removed.`,
    );
    if (!confirmed) return;

    setWorking(true);
    try {
      await api.delete<ApiResponse>(`/admin/family-links/users/${account.userId}`);
      toast.success("User account unlinked. Family access will be denied on subsequent requests.");
      await loadAccounts();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not unlink this account.");
    } finally {
      setWorking(false);
    }
  }

  async function createNewAccount() {
    const userName = newUserName.trim();
    const email = newEmail.trim().toLowerCase();

    const phone = newPhone.trim();
    if (userName.length < 2 || userName.length > 100 || !email || !phone || !newPassword) {
      toast.error("Enter a name (2–100 characters), email, 10-digit mobile number and password.");
      return;
    }
    if (email.length > 150 || !/^\S+@\S+\.\S+$/.test(email)) {
      toast.error("Enter a valid email address (maximum 150 characters).");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      toast.error("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    const passwordBytes = new TextEncoder().encode(newPassword).length;
    if (
      newPassword.length < 8 ||
      passwordBytes > 72 ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword) ||
      !/[^A-Za-z0-9]/.test(newPassword)
    ) {
      toast.error("Password must have at least 8 characters, one uppercase letter, one number and one special character, and must not exceed 72 UTF-8 bytes.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("The password and confirmation do not match.");
      return;
    }

    setWorking(true);
    try {
      const response = await api.post<ApiResponse<RegisterResponse>>("/auth/register", {
        userName,
        email,
        phone,
        password: newPassword,
      });

      const registeredUserId = Number(response.data?.userId);
      const registeredEmail = response.data?.email ?? email;

      if (!Number.isSafeInteger(registeredUserId) || registeredUserId <= 0) {
        throw new Error("The registration response did not include a valid User ID.");
      }

      setPendingRegistration({
        userId: registeredUserId,
        userName,
        email: registeredEmail,
      });
      setRegistrationOtp("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("New User account created. Verify the email with the OTP to continue linking.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the User account.");
    } finally {
      setWorking(false);
    }
  }

  async function verifyNewAccountOtp() {
    if (!pendingRegistration) return;
    if (!/^\d{6}$/.test(registrationOtp.trim())) {
      toast.error("Enter the complete six-digit email verification code.");
      return;
    }

    setOtpLoading(true);
    try {
      await api.post<ApiResponse>("/auth/verify-otp", {
        email: pendingRegistration.email,
        otp: registrationOtp.trim(),
      });

      const verifiedAccount: UnlinkedAccount = {
        userId: pendingRegistration.userId,
        userName: pendingRegistration.userName,
        email: pendingRegistration.email,
        personMatchCount: 0,
        matchStatus: "unmatched",
      };

      setSelectedUser(verifiedAccount);
      setAccountSearch(verifiedAccount.email);
      setAccountSearchResults([verifiedAccount]);
      setPendingRegistration(null);
      setRegistrationOtp("");
      setNewAccountMode("existing");
      setSelectedPerson(null);
      setPeople([]);
      setPersonSearch("");
      toast.success("Email verified. The new User is selected; now choose the matching family member below.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Email verification failed.");
    } finally {
      setOtpLoading(false);
    }
  }

  async function resendNewAccountOtp() {
    if (!pendingRegistration) return;

    setOtpLoading(true);
    try {
      await api.post<ApiResponse>("/auth/resend-otp", {
        email: pendingRegistration.email,
      });
      toast.success(`A new verification code has been sent to ${pendingRegistration.email}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not resend the verification code.");
    } finally {
      setOtpLoading(false);
    }
  }

  function selectUnlinkedAccount(account: UnlinkedAccount) {
    setSelectedUser(account);
    setSelectedPerson(null);
    setPeople([]);
    setAccountSearch(account.email);
    setAccountSearchResults([account]);
    setNewAccountMode("existing");
    setTab("new");
  }

  return (
    <PageFade>
      <PageHeader
        title="Family Account Links"
        description="Manage unlinked accounts, view existing family links, and connect new login accounts to family members."
        breadcrumbs={[{ label: "Users" }, { label: "Family Account Links" }]}
      />

      <div className="space-y-5">
        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex flex-wrap gap-2">
              <Button variant={tab === "unlinked" ? "default" : "outline"} onClick={() => setTab("unlinked")}>
                <Users className="mr-2 size-4" /> Unlinked accounts
              </Button>
              <Button variant={tab === "linked" ? "default" : "outline"} onClick={() => setTab("linked")}>
                <Link2 className="mr-2 size-4" /> Linked accounts
              </Button>
              <Button variant={tab === "new" ? "default" : "outline"} onClick={() => setTab("new")}>
                <UserPlus className="mr-2 size-4" /> Link new account
              </Button>
              {tab !== "new" && (
                <Button variant="outline" onClick={() => void loadAccounts()} disabled={loading}>
                  <RefreshCw className={`mr-2 size-4 ${loading ? "animate-spin" : ""}`} /> Refresh
                </Button>
              )}
            </div>

            {tab !== "new" && (
              <>
                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="pl-9"
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void loadAccounts();
                        }
                      }}
                      placeholder="Search account, email, person or family"
                    />
                  </div>
                  <Button variant="secondary" onClick={() => void loadAccounts()} disabled={loading}>Search</Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {pagination ? `${pagination.total} account(s) found. Showing up to 50.` : ""}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {tab === "unlinked" && (
          <Card>
            <CardContent className="p-4">
              <h2 className="mb-3 font-semibold">Verified unlinked User accounts</h2>
              <div className="space-y-2">
                {accounts.map(account => (
                  <div key={account.userId} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="font-medium">{account.userName} · User #{account.userId}</div>
                      <div className="text-sm text-muted-foreground">{account.email}</div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {account.matchStatus === "unique_candidate"
                          ? "One email match"
                          : account.matchStatus === "ambiguous"
                            ? `${account.personMatchCount} email matches — verify carefully`
                            : "No matching person email"}
                      </div>
                    </div>
                    <Button size="sm" onClick={() => selectUnlinkedAccount(account)}>
                      <Link2 className="mr-2 size-4" /> Select to link
                    </Button>
                  </div>
                ))}
                {!loading && accounts.length === 0 && (
                  <p className="py-8 text-center text-sm text-muted-foreground">No unlinked verified User accounts found.</p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {tab === "linked" && (
          <Card>
            <CardContent className="p-4">
              <h2 className="mb-3 font-semibold">Currently linked User accounts</h2>
              <div className="space-y-3">
                {linkedAccounts.map(account => (
                  <div key={account.userId} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {account.userName} <span className="font-normal text-muted-foreground">· User #{account.userId}</span>
                      </div>
                      <div className="text-sm text-muted-foreground">{account.email}</div>
                      <div className="mt-1 text-sm">{account.personName} · {account.familyName ?? "Family unavailable"}</div>
                      <div className="text-xs text-muted-foreground">
                        Person #{account.personId} · Family #{account.familyId ?? "—"} · {account.linkMethod}
                      </div>
                    </div>
                    <Button variant="destructive" size="sm" disabled={working} onClick={() => void unlinkAccount(account)}>
                      <Link2Off className="mr-2 size-4" /> Unlink
                    </Button>
                  </div>
                ))}
                {!loading && linkedAccounts.length === 0 && (
                  <p className="py-8 text-center text-sm text-muted-foreground">No linked User accounts found.</p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {tab === "new" && (
          <div className="space-y-5">
            <Card>
              <CardContent className="p-4 sm:p-5">
                <h2 className="font-semibold">Link New Account</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Link an existing verified User account or create a new User account and verify its email first.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    variant={newAccountMode === "existing" ? "default" : "outline"}
                    onClick={() => setNewAccountMode("existing")}
                  >
                    <Users className="mr-2 size-4" /> Existing account
                  </Button>
                  <Button
                    variant={newAccountMode === "create" ? "default" : "outline"}
                    onClick={() => setNewAccountMode("create")}
                  >
                    <UserPlus className="mr-2 size-4" /> Create new account
                  </Button>
                </div>
              </CardContent>
            </Card>

            {newAccountMode === "create" && (
              <Card>
                <CardContent className="space-y-4 p-4 sm:p-5">
                  {!pendingRegistration ? (
                    <>
                      <div>
                        <h3 className="font-semibold">Create a new User login</h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                          This uses the same registration and password policy as normal signup. The new account must verify its email before it can be linked.
                        </p>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label htmlFor="new-user-name" className="text-sm font-medium">Full name</label>
                          <Input id="new-user-name" value={newUserName} onChange={event => setNewUserName(event.target.value)} placeholder="Enter full name" disabled={working} />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-email" className="text-sm font-medium">Email address</label>
                          <Input id="new-user-email" type="email" value={newEmail} onChange={event => setNewEmail(event.target.value)} placeholder="name@example.com" disabled={working} />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-phone" className="text-sm font-medium">Phone number</label>
                          <Input id="new-user-phone" type="tel" inputMode="numeric" maxLength={10} value={newPhone} onChange={event => setNewPhone(event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit Indian mobile number" disabled={working} required />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-password" className="text-sm font-medium">Initial password</label>
                          <Input id="new-user-password" type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="Create a password" disabled={working} />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label htmlFor="new-user-confirm-password" className="text-sm font-medium">Confirm password</label>
                          <Input id="new-user-confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Re-enter the password" disabled={working} />
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Password policy: at least 8 characters, one uppercase letter, one number and one special character. Maximum 72 UTF-8 bytes.
                      </p>
                      <div className="flex justify-end">
                        <Button onClick={() => void createNewAccount()} disabled={working}>
                          <UserPlus className="mr-2 size-4" /> {working ? "Creating account..." : "Create account and send OTP"}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 size-5 text-primary" />
                        <div>
                          <h3 className="font-semibold">Verify the new User account</h3>
                          <p className="mt-1 text-sm text-muted-foreground">
                            A six-digit verification code was sent to {pendingRegistration.email}. The account cannot be linked until verification succeeds.
                          </p>
                        </div>
                      </div>
                      <div className="max-w-sm space-y-2">
                        <label htmlFor="new-user-otp" className="text-sm font-medium">Email verification code</label>
                        <Input
                          id="new-user-otp"
                          inputMode="numeric"
                          maxLength={6}
                          value={registrationOtp}
                          onChange={event => setRegistrationOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                          placeholder="Enter 6-digit OTP"
                          disabled={otpLoading}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button onClick={() => void verifyNewAccountOtp()} disabled={otpLoading || registrationOtp.length !== 6}>
                          <CheckCircle2 className="mr-2 size-4" /> Verify email
                        </Button>
                        <Button variant="outline" onClick={() => void resendNewAccountOtp()} disabled={otpLoading}>
                          <RefreshCw className="mr-2 size-4" /> Resend OTP
                        </Button>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {newAccountMode === "existing" && (
              <Card>
                <CardContent className="p-4 sm:p-5">
                  <h3 className="font-semibold">Select the matching family member</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Search for an existing verified, unlinked User account. You can also select one from the Unlinked Accounts tab.
                  </p>

                  <div className="mt-4 space-y-2">
                    <label htmlFor="family-link-account-search" className="text-sm font-medium">Select User account</label>
                    <div className="flex gap-2">
                      <Input
                        id="family-link-account-search"
                        value={accountSearch}
                        onChange={event => setAccountSearch(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void searchUnlinkedAccounts();
                          }
                        }}
                        placeholder="Search username or email address"
                        disabled={accountSearchLoading || working}
                      />
                      <Button variant="outline" onClick={() => void searchUnlinkedAccounts()} disabled={accountSearchLoading || working || !accountSearch.trim()}>
                        <Search className="size-4" />
                      </Button>
                    </div>
                    <div className="max-h-52 space-y-2 overflow-y-auto">
                      {accountSearchResults.map(account => (
                        <button
                          key={account.userId}
                          type="button"
                          onClick={() => {
                            setSelectedUser(account);
                            setSelectedPerson(null);
                            setPeople([]);
                          }}
                          className={`w-full rounded-lg border p-3 text-left transition hover:bg-accent ${selectedUser?.userId === account.userId ? "border-primary bg-accent" : "border-border"}`}
                        >
                          <div className="font-medium">{account.userName} · User #{account.userId}</div>
                          <div className="text-sm text-muted-foreground">{account.email}</div>
                          <div className="text-xs text-muted-foreground">
                            {account.matchStatus === "unique_candidate"
                              ? "One email match"
                              : account.matchStatus === "ambiguous"
                                ? `${account.personMatchCount} email matches — verify carefully`
                                : "No matching person email"}
                          </div>
                        </button>
                      ))}
                      {accountSearchResults.length === 0 && (
                        <p className="py-3 text-sm text-muted-foreground">Search to find a verified, unlinked User account.</p>
                      )}
                    </div>
                  </div>

                  {selectedUser && (
                    <div className="mt-4 rounded-lg border border-primary/30 bg-accent/40 p-3 text-sm">
                      <span className="font-medium">Selected account:</span> {selectedUser.userName} · {selectedUser.email} · User #{selectedUser.userId}
                    </div>
                  )}

                  <div className="mt-5 border-t pt-4">
                    <label htmlFor="family-link-person-search" className="text-sm font-medium">Select family member</label>
                    <div className="mt-2 flex gap-2">
                      <Input
                        id="family-link-person-search"
                        value={personSearch}
                        onChange={event => setPersonSearch(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void searchPeople();
                          }
                        }}
                        placeholder="Search name, email or Person ID"
                        disabled={!selectedUser || working}
                      />
                      <Button onClick={() => void searchPeople()} disabled={!selectedUser || working || !personSearch.trim()}>
                        <Search className="size-4" />
                      </Button>
                    </div>

                    <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto">
                      {people.map(person => (
                        <button
                          key={person.personId}
                          type="button"
                          disabled={person.alreadyLinked}
                          onClick={() => setSelectedPerson(person)}
                          className={`w-full rounded-lg border p-3 text-left ${person.alreadyLinked ? "cursor-not-allowed opacity-50" : "hover:bg-accent"} ${selectedPerson?.personId === person.personId ? "border-primary bg-accent" : "border-border"}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{person.fullName}</span>
                            <span className="text-xs text-muted-foreground">Person #{person.personId}</span>
                          </div>
                          <div className="text-sm text-muted-foreground">{person.familyName} · Family #{person.familyId}</div>
                          <div className="text-xs text-muted-foreground">Father: {person.fatherName || "—"} · Mother: {person.motherName || "—"}</div>
                          {person.alreadyLinked && <span className="text-xs font-medium text-destructive">Already linked</span>}
                        </button>
                      ))}
                      {people.length === 0 && (
                        <p className="py-6 text-center text-sm text-muted-foreground">
                          {selectedUser ? "Search to find a family member." : "Select a User account above, then search for a family member."}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                      <p className="text-sm text-muted-foreground">
                        {selectedPerson ? `Selected: ${selectedPerson.fullName}` : "No person selected"}
                      </p>
                      <Button onClick={() => void linkSelected()} disabled={!selectedUser || !selectedPerson || working}>
                        <Link2 className="mr-2 size-4" /> {working ? "Linking..." : "Link account"}
                      </Button>
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">
                      Email mismatches require explicit confirmation. Ambiguous email matches must be manually verified by Admin before linking.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </PageFade>
  );
}
