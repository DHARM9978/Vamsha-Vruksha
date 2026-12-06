import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Heart, Loader2, Network, Users, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { FamilyTreeNodeData } from "@/components/tree/family-tree-graph";
import {
  fetchDirectionalPeople,
  fetchImmediateRelationships,
  type DirectionalPeopleData,
  type ExplorerPerson,
  type ImmediateRelationshipItem,
} from "@/lib/family-tree-explorer-api";

interface PersonRelationshipExplorerProps {
  familyId: number;
  person: FamilyTreeNodeData;
  onSelectPerson: (person: FamilyTreeNodeData) => void;
  onFocusTree: (personId: number) => Promise<void>;
}

function toTreeNode(person: ExplorerPerson): FamilyTreeNodeData {
  return {
    id: String(person.personId),
    personId: person.personId,
    familyId: person.familyId,
    firstName: person.firstName || person.fullName || "Unknown",
    lastName: person.lastName ?? null,
    fullName: person.fullName || [person.firstName, person.lastName].filter(Boolean).join(" "),
    gender: person.gender || "",
    dob: person.dob ?? null,
    originalNative: person.originalNative ?? null,
    isSelectedFamilyMember: true,
    isTreeRoot: false,
  };
}

function toRelatedTreeNode(item: ImmediateRelationshipItem): FamilyTreeNodeData {
  const related = item.relatedPerson;
  return {
    id: String(item.relatedPersonId),
    personId: item.relatedPersonId,
    familyId: related.familyId,
    firstName: related.firstName || related.fullName || "Unknown",
    lastName: related.lastName ?? null,
    fullName: related.fullName || [related.firstName, related.lastName].filter(Boolean).join(" "),
    gender: related.gender || "",
    dob: related.dob ?? null,
    originalNative: related.originalNative ?? null,
    isSelectedFamilyMember: true,
    isTreeRoot: false,
  };
}

function ErrorMessage({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      <span className="text-muted-foreground">{message}</span>
    </div>
  );
}

interface RelationshipGroupProps {
  title: string;
  icon: React.ReactNode;
  items: ImmediateRelationshipItem[];
  onSelect: (person: FamilyTreeNodeData) => void;
}

function RelationshipGroup({ title, icon, items, onSelect }: RelationshipGroupProps) {
  return (
    <section className="rounded-xl border border-border bg-background p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="text-primary">{icon}</span>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No linked records</p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const related = item.relatedPerson;
            const name = related.fullName || [related.firstName, related.lastName].filter(Boolean).join(" ") || "Unknown person";
            return (
              <button
                key={`${item.relationId}-${item.relatedPersonId}`}
                type="button"
                onClick={() => onSelect(toRelatedTreeNode(item))}
                className="w-full rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-primary/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block truncate text-sm font-semibold text-foreground">{name}</span>
                <span className="mt-1 block text-xs capitalize text-muted-foreground">{related.gender || "Gender not available"}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface DirectionalPanelProps {
  title: string;
  description: string;
  data: DirectionalPeopleData | null;
  loading: boolean;
  error: string;
  open: boolean;
  onToggle: () => void;
  onSelect: (person: FamilyTreeNodeData) => void;
}

function DirectionalPanel({
  title,
  description,
  data,
  loading,
  error,
  open,
  onToggle,
  onSelect,
}: DirectionalPanelProps) {
  return (
    <Card className="shadow-soft">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <div>
          <CardTitle className="text-base">{title}</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onToggle} disabled={loading}>
          {loading ? <Loader2 className="size-4 animate-spin" /> : null}
          {open ? "Hide" : data ? "Reload" : "Load"}
        </Button>
      </CardHeader>
      {open ? (
        <CardContent className="space-y-3">
          {error ? <ErrorMessage message={error} /> : null}
          {loading ? (
            <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading {title.toLowerCase()}…
            </div>
          ) : data ? (
            <>
              {data.people.length === 0 ? (
                <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">No recorded {title.toLowerCase()} found.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {data.people.map((person) => (
                    <button
                      key={`${person.personId}-${person.generation ?? 0}`}
                      type="button"
                      onClick={() => onSelect(toTreeNode(person))}
                      className="rounded-lg border border-border bg-background p-3 text-left transition hover:border-primary/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">{person.fullName || [person.firstName, person.lastName].filter(Boolean).join(" ")}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">Generation {person.generation ?? "—"}</span>
                    </button>
                  ))}
                </div>
              )}
              {data.meta.truncated ? (
                <p className="text-xs text-muted-foreground">The response reached its traversal limit. Some relatives may not be included.</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {data.meta.totalPeople} people · {data.meta.totalRelationships} recorded relationships
              </p>
            </>
          ) : null}
        </CardContent>
      ) : null}
    </Card>
  );
}

export function PersonRelationshipExplorer({
  familyId,
  person,
  onSelectPerson,
  onFocusTree,
}: PersonRelationshipExplorerProps) {
  const [relationships, setRelationships] = useState<Awaited<ReturnType<typeof fetchImmediateRelationships>> | null>(null);
  const [relationshipsLoading, setRelationshipsLoading] = useState(false);
  const [relationshipsError, setRelationshipsError] = useState("");

  const [ancestors, setAncestors] = useState<DirectionalPeopleData | null>(null);
  const [descendants, setDescendants] = useState<DirectionalPeopleData | null>(null);
  const [ancestorsOpen, setAncestorsOpen] = useState(false);
  const [descendantsOpen, setDescendantsOpen] = useState(false);
  const [ancestorsLoading, setAncestorsLoading] = useState(false);
  const [descendantsLoading, setDescendantsLoading] = useState(false);
  const [ancestorsError, setAncestorsError] = useState("");
  const [descendantsError, setDescendantsError] = useState("");
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusError, setFocusError] = useState("");

  const relationshipAbort = useRef<AbortController | null>(null);
  const ancestorsAbort = useRef<AbortController | null>(null);
  const descendantsAbort = useRef<AbortController | null>(null);

  const isInsideSelectedFamily = person.familyId === familyId;

  useEffect(() => {
    relationshipAbort.current?.abort();
    ancestorsAbort.current?.abort();
    descendantsAbort.current?.abort();

    const controller = new AbortController();
    relationshipAbort.current = controller;

    setRelationships(null);
    setRelationshipsError("");
    setRelationshipsLoading(isInsideSelectedFamily);
    setAncestors(null);
    setDescendants(null);
    setAncestorsOpen(false);
    setDescendantsOpen(false);
    setAncestorsError("");
    setDescendantsError("");
    setAncestorsLoading(false);
    setDescendantsLoading(false);
    setFocusError("");
    setFocusLoading(false);

    if (!isInsideSelectedFamily) {
      return () => {
        controller.abort();
        ancestorsAbort.current?.abort();
        descendantsAbort.current?.abort();
      };
    }

    void fetchImmediateRelationships(familyId, person.personId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRelationships(data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setRelationshipsError(error instanceof Error ? error.message : "Unable to load relationships.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRelationshipsLoading(false);
      });

    return () => {
      controller.abort();
      ancestorsAbort.current?.abort();
      descendantsAbort.current?.abort();
    };
  }, [familyId, person.personId, isInsideSelectedFamily]);

  const loadDirectional = useCallback(async (direction: "ancestors" | "descendants") => {
    if (!isInsideSelectedFamily) return;

    if (direction === "ancestors") {
      ancestorsAbort.current?.abort();
      const controller = new AbortController();
      ancestorsAbort.current = controller;
      setAncestorsOpen(true);
      setAncestorsLoading(true);
      setAncestorsError("");
      try {
        const data = await fetchDirectionalPeople(familyId, person.personId, direction, controller.signal);
        if (!controller.signal.aborted) setAncestors(data);
      } catch (error) {
        if (!controller.signal.aborted) setAncestorsError(error instanceof Error ? error.message : "Unable to load ancestors.");
      } finally {
        if (!controller.signal.aborted) setAncestorsLoading(false);
      }
      return;
    }

    descendantsAbort.current?.abort();
    const controller = new AbortController();
    descendantsAbort.current = controller;
    setDescendantsOpen(true);
    setDescendantsLoading(true);
    setDescendantsError("");
    try {
      const data = await fetchDirectionalPeople(familyId, person.personId, direction, controller.signal);
      if (!controller.signal.aborted) setDescendants(data);
    } catch (error) {
      if (!controller.signal.aborted) setDescendantsError(error instanceof Error ? error.message : "Unable to load descendants.");
    } finally {
      if (!controller.signal.aborted) setDescendantsLoading(false);
    }
  }, [familyId, person.personId, isInsideSelectedFamily]);

  const handleFocusTree = useCallback(async () => {
    if (!isInsideSelectedFamily) return;
    setFocusLoading(true);
    setFocusError("");
    try {
      await onFocusTree(person.personId);
    } catch (error) {
      setFocusError(error instanceof Error ? error.message : "Unable to focus the tree on this person.");
    } finally {
      setFocusLoading(false);
    }
  }, [isInsideSelectedFamily, onFocusTree, person.personId]);

  const groups = relationships?.groups;

  return (
    <div className="space-y-4">
      <Card className="shadow-soft">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Person exploration</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">Explore recorded relationships and generations for {person.fullName}.</p>
          </div>
          {isInsideSelectedFamily ? (
            <Button type="button" variant="outline" onClick={() => void handleFocusTree()} disabled={focusLoading}>
              {focusLoading ? <Loader2 className="size-4 animate-spin" /> : <Network className="size-4" />}
              Focus tree here
            </Button>
          ) : null}
        </CardHeader>
        {focusError ? <CardContent className="pt-0"><ErrorMessage message={focusError} /></CardContent> : null}
      </Card>

      {!isInsideSelectedFamily ? (
        <Card className="shadow-soft">
          <CardContent className="p-4 text-sm text-muted-foreground">
            This person is displayed as a directly connected spouse. Their separate family relationships and branches are not expanded from the selected family.
          </CardContent>
        </Card>
      ) : (
      <>
      <Card className="shadow-soft">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Immediate relationships</CardTitle>
          <p className="text-sm text-muted-foreground">These groups come from the authenticated, family-scoped relationships API.</p>
        </CardHeader>
        <CardContent>
          {relationshipsLoading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading relationships…</div>
          ) : relationshipsError ? (
            <ErrorMessage message={relationshipsError} />
          ) : groups ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <RelationshipGroup title="Parents" icon={<UserRound className="size-4" />} items={groups.parents} onSelect={onSelectPerson} />
              <RelationshipGroup title="Children" icon={<Users className="size-4" />} items={groups.children} onSelect={onSelectPerson} />
              <RelationshipGroup title="Siblings" icon={<Users className="size-4" />} items={groups.siblings} onSelect={onSelectPerson} />
              <RelationshipGroup title="Spouses" icon={<Heart className="size-4" />} items={groups.spouses} onSelect={onSelectPerson} />
              <RelationshipGroup title="Other" icon={<Network className="size-4" />} items={groups.other} onSelect={onSelectPerson} />
            </div>
          ) : null}
          {relationships ? <p className="mt-3 text-xs text-muted-foreground">{relationships.meta.totalRelationships} recorded relationships in this view</p> : null}
        </CardContent>
      </Card>

      <DirectionalPanel
        title="Ancestors"
        description="Parents, grandparents and earlier recorded generations."
        data={ancestors}
        loading={ancestorsLoading}
        error={ancestorsError}
        open={ancestorsOpen}
        onToggle={() => ancestorsOpen ? setAncestorsOpen(false) : void loadDirectional("ancestors")}
        onSelect={onSelectPerson}
      />
      <DirectionalPanel
        title="Descendants"
        description="Children, grandchildren and later recorded generations."
        data={descendants}
        loading={descendantsLoading}
        error={descendantsError}
        open={descendantsOpen}
        onToggle={() => descendantsOpen ? setDescendantsOpen(false) : void loadDirectional("descendants")}
        onSelect={onSelectPerson}
      />
      </>
      )}
    </div>
  );
}
