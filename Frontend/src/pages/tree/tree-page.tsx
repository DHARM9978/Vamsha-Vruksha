import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  GitBranch,
  Loader2,
  Users,
  Network,
  RefreshCw,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { PageFade } from "@/components/ui/motion";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import {
  FamilyTreeGraph,
  type FamilyTreeNodeData,
  type FamilyTreeEdgeData,
} from "@/components/tree/family-tree-graph";

import { api, type ApiResponse } from "@/lib/api-client";
import { fetchAllFamilies } from "@/lib/family-api";
import { PersonRelationshipExplorer } from "@/components/tree/person-relationship-explorer";

interface BackendFamily {
  familyId: number;
  familyName: string;
  referenceId: number | string;
  nativePlace?: string | null;
  totalMembers?: number;
  headPersonName?: string | null;
}


interface TreeNode {
  data: FamilyTreeNodeData;
}

interface TreeEdge {
  data: FamilyTreeEdgeData;
}

function formatDate(value: string | null): string {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toLocaleDateString();
}

interface FamilyTreeResponse {
  family: {
    Family_Id: number;
    Family_Name: string;
    Reference_Id: number | string;
    Native_Place: string | null;
    Gotra_Id: number | null;
  };

  headPerson: {
    personId: number;
    fullName: string;
    gender: string;
    dob: string | null;
  } | null;

  focusPerson?: {
    personId: number;
    fullName: string;
    gender: string;
    dob: string | null;
  } | null;

  nodes: TreeNode[];
  edges: TreeEdge[];

  meta: {
    totalNodes: number;
    totalEdges: number;
    familyMembers: number;
    connectedMembers: number;
    maxDepth: number;
    traversalScope?: "family" | "authorized_bloodline";
    rootPersonId?: number;
    canonicalFamilyHeadPersonId?: number | null;
    focusPersonId?: number;
    truncated: boolean;
  };
}

export function TreePage() {
  const [families, setFamilies] = useState<BackendFamily[]>([]);
  const [selectedFamilyId, setSelectedFamilyId] = useState("");

  const [tree, setTree] = useState<FamilyTreeResponse | null>(null);

  const [selectedPerson, setSelectedPerson] =
    useState<FamilyTreeNodeData | null>(null);
  const selectedPersonDetailsRef = useRef<HTMLDivElement | null>(null);

  const [familiesLoading, setFamiliesLoading] = useState(true);
  const [treeLoading, setTreeLoading] = useState(false);

  const [familiesError, setFamiliesError] = useState("");
  const [treeError, setTreeError] = useState("");

  // Load families.
  const loadFamilies = useCallback(async () => {
    setFamiliesLoading(true);
    setFamiliesError("");

    try {
      const items = await fetchAllFamilies<BackendFamily>();

      setFamilies(items);

      setSelectedFamilyId((current) => {
        if (
          current &&
          items.some(
            (family) => String(family.familyId) === current,
          )
        ) {
          return current;
        }

        return items[0] ? String(items[0].familyId) : "";
      });
    } catch (error) {
      setFamiliesError(
        error instanceof Error
          ? error.message
          : "Unable to load families.",
      );

      setFamilies([]);
      setSelectedFamilyId("");
    } finally {
      setFamiliesLoading(false);
    }
  }, []);

  // Load selected family tree.
  const loadTree = useCallback(async (familyId: string) => {
    if (!familyId) {
      setTree(null);
      setSelectedPerson(null);
      setTreeError("");
      return;
    }

    setTreeLoading(true);
    setTreeError("");
    setTree(null);
    setSelectedPerson(null);

    try {
      const response = await api.get<
        ApiResponse<FamilyTreeResponse>
      >(
        `/families/${encodeURIComponent(
          familyId,
        )}/tree?maxDepth=4&maxNodes=10000`,
      );

      if (
        !response.success ||
        !response.data ||
        !Array.isArray(response.data.nodes) ||
        !Array.isArray(response.data.edges)
      ) {
        throw new Error(
          response.message ||
            "The family tree response is incomplete.",
        );
      }

      setTree(response.data);
    } catch (error) {
      setTreeError(
        error instanceof Error
          ? error.message
          : "Unable to load this family tree.",
      );

      setTree(null);
    } finally {
      setTreeLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFamilies();
  }, [loadFamilies]);

  useEffect(() => {
    if (selectedFamilyId) {
      void loadTree(selectedFamilyId);
    } else {
      setTree(null);
    }
  }, [selectedFamilyId, loadTree]);

  const selectedFamily = useMemo(
    () =>
      families.find(
        (family) =>
          String(family.familyId) === selectedFamilyId,
      ) ?? null,
    [families, selectedFamilyId],
  );

  const handlePersonSelect = useCallback(
    (person: FamilyTreeNodeData) => {
      setSelectedPerson(person);
    },
    [],
  );

  // When a person is selected from the graph, bring the explorer panel into
  // view. This is especially important after the graph exits fullscreen.
  const hasSelectedPerson = Boolean(selectedPerson);
  const selectedPersonId = selectedPerson?.personId;

  useEffect(() => {
    if (!hasSelectedPerson) return;

    const frame = window.requestAnimationFrame(() => {
      selectedPersonDetailsRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [hasSelectedPerson, selectedPersonId]);

  // Match the backend-selected tree starting person to its graph node ID.
  const rootId = useMemo(() => {
    const startingPersonId =
      tree?.focusPerson?.personId ??
      tree?.meta.focusPersonId ??
      tree?.headPerson?.personId;

    if (!startingPersonId || !tree) return undefined;

    return tree.nodes.find(
      (node) => node.data.personId === startingPersonId,
    )?.data.id;
  }, [tree]);

  const canonicalFamilyHeadName = useMemo(() => {
    const canonicalHeadId = tree?.meta.canonicalFamilyHeadPersonId;
    if (!tree || !canonicalHeadId) return "Not configured";
    return tree.nodes.find(
      (node) => node.data.personId === canonicalHeadId,
    )?.data.fullName ?? "Not present in this tree view";
  }, [tree]);

  // Re-query the existing graph endpoint with a selected person as its focus.
  // The backend still enforces the caller's family/bloodline authorization.
  const focusTreeOnPerson = useCallback(async (personId: number) => {
    if (!selectedFamilyId) {
      throw new Error("Select a family before focusing the tree.");
    }

    const response = await api.get<ApiResponse<FamilyTreeResponse>>(
      `/families/${encodeURIComponent(selectedFamilyId)}/tree?focusPersonId=${encodeURIComponent(String(personId))}&maxDepth=10&maxNodes=2000`,
    );

    if (
      !response.success ||
      !response.data ||
      !Array.isArray(response.data.nodes) ||
      !Array.isArray(response.data.edges)
    ) {
      throw new Error(response.message || "The focused family tree response is incomplete.");
    }

    const focusedNode = response.data.nodes.find(
      (node) => node.data.personId === personId,
    );

    if (!focusedNode) {
      throw new Error("The selected person was not included in the focused tree response.");
    }

    setTree(response.data);
    setSelectedPerson(focusedNode.data);
  }, [selectedFamilyId]);

  const handleRefresh = () => {
    if (selectedFamilyId) {
      void loadTree(selectedFamilyId);
    } else {
      void loadFamilies();
    }
  };

  return (
    <PageFade>
      <PageHeader
        title="Family Tree"
        description="Explore family generations, parents, spouses, children, and their relationships."
        breadcrumbs={[{ label: "Family Tree" }]}
      />

      <div className="space-y-6">
        {/* Family selector */}
        <Card className="shadow-soft">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="tree-family"
                className="mb-2 block text-sm font-semibold text-foreground"
              >
                Select family
              </label>

              <select
                id="tree-family"
                value={selectedFamilyId}
                onChange={(event) =>
                  setSelectedFamilyId(event.target.value)
                }
                disabled={
                  familiesLoading || families.length === 0
                }
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                {families.length === 0 ? (
                  <option value="">No families available</option>
                ) : (
                  families.map((family) => (
                    <option
                      key={family.familyId}
                      value={String(family.familyId)}
                    >
                      {family.familyName} · Ref{" "}
                      {family.referenceId}
                    </option>
                  ))
                )}
              </select>

              {selectedFamily?.nativePlace && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Native place: {selectedFamily.nativePlace}
                </p>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleRefresh}
              disabled={familiesLoading || treeLoading}
            >
              {familiesLoading || treeLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              Refresh
            </Button>
          </CardContent>
        </Card>

        {/* Family loading error */}
        {familiesError && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
          >
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />

            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground">
                Unable to load families
              </p>

              <p className="mt-1 text-muted-foreground">
                {familiesError}
              </p>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => void loadFamilies()}
              >
                Try again
              </Button>
            </div>
          </div>
        )}

        {/* Loading and empty states */}
        {familiesLoading ? (
          <Card className="shadow-soft">
            <CardContent className="flex min-h-72 items-center justify-center gap-3 text-sm text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
              Loading families…
            </CardContent>
          </Card>
        ) : !familiesError && families.length === 0 ? (
          <Card className="shadow-soft">
            <CardContent className="flex min-h-72 flex-col items-center justify-center text-center">
              <Users className="size-10 text-muted-foreground" />

              <h2 className="mt-4 font-semibold text-foreground">
                No families available
              </h2>

              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                Create a family and add its members before
                exploring the family tree.
              </p>
            </CardContent>
          </Card>
        ) : treeLoading ? (
          <Card className="shadow-soft">
            <CardContent className="flex min-h-72 items-center justify-center gap-3 text-sm text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
              Loading family tree…
            </CardContent>
          </Card>
        ) : treeError ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
          >
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />

            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground">
                Unable to load family tree
              </p>

              <p className="mt-1 text-muted-foreground">
                {treeError}
              </p>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => void loadTree(selectedFamilyId)}
              >
                Try again
              </Button>
            </div>
          </div>
        ) : tree ? (
          <>
            {/* Family statistics */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Card className="shadow-soft">
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Users className="size-5" />
                  </div>

                  <div>
                    <p className="text-xs text-muted-foreground">
                      Family members
                    </p>

                    <p className="text-xl font-semibold tabular-nums">
                      {tree.meta.familyMembers}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-soft">
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Network className="size-5" />
                  </div>

                  <div>
                    <p className="text-xs text-muted-foreground">
                      Connected relatives
                    </p>

                    <p className="text-xl font-semibold tabular-nums">
                      {tree.meta.connectedMembers}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-soft">
                <CardContent className="flex items-center gap-3 p-4">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <GitBranch className="size-5" />
                  </div>

                  <div>
                    <p className="text-xs text-muted-foreground">
                      Relationships
                    </p>

                    <p className="text-xl font-semibold tabular-nums">
                      {tree.meta.totalEdges}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-soft">
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">
                    Tree starting person
                  </p>

                  <p className="mt-1 truncate text-sm font-semibold">
                    {tree.focusPerson?.fullName ?? tree.headPerson?.fullName ?? "Not available"}
                  </p>

                  <p className="mt-1 text-xs text-muted-foreground">
                    Canonical family head: {canonicalFamilyHeadName}
                  </p>
                </CardContent>
              </Card>
            </div>

            {tree.meta.truncated && (
              <div className="rounded-lg border border-gold/40 bg-secondary/60 px-4 py-3 text-sm text-muted-foreground">
                This tree has been limited by the backend
                traversal settings. Some connected relatives
                may not be displayed.
              </div>
            )}

            {/* Family graph */}
            {tree.nodes.length === 0 ? (
              <Card className="shadow-soft">
                <CardContent className="flex min-h-64 flex-col items-center justify-center text-center">
                  <GitBranch className="size-10 text-muted-foreground" />

                  <h2 className="mt-4 font-semibold">
                    No people in this family yet
                  </h2>

                  <p className="mt-1 text-sm text-muted-foreground">
                    Add family members to generate the family tree.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <Card className="shadow-soft">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    {tree.family.Family_Name}
                  </CardTitle>

                  <p className="text-sm text-muted-foreground">
                    Parents appear above their children, spouses
                    beside their partners, and grandchildren
                    in the generations below.
                  </p>
                </CardHeader>

                <CardContent>
                  <FamilyTreeGraph
                    nodes={tree.nodes}
                    edges={tree.edges}
                    rootId={rootId}
                    selectedId={selectedPerson?.id}
                    onSelect={handlePersonSelect}
                    wheelSensitivity={
                      tree.meta.traversalScope === "family" ? 0.36 : 0.18
                    }
                  />
                </CardContent>
              </Card>
            )}

            {/* Selected person details */}
            {selectedPerson && (
              <div
                ref={selectedPersonDetailsRef}
                className="scroll-mt-6 space-y-4"
              >
                <Card className="shadow-soft">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">
                      Selected person
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-xs text-muted-foreground">
                        Name
                      </p>

                      <p className="font-semibold">
                        {selectedPerson.fullName}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground">
                        Gender
                      </p>

                      <p className="font-semibold capitalize">
                        {selectedPerson.gender || "Not available"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground">
                        Date of birth
                      </p>

                      <p className="font-semibold">
                        {formatDate(selectedPerson.dob)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground">
                        Native place
                      </p>

                      <p className="font-semibold">
                        {selectedPerson.originalNative ||
                          "Not available"}
                      </p>
                    </div>
                  </CardContent>
                </Card>

                <PersonRelationshipExplorer
                  familyId={Number(selectedFamilyId)}
                  person={selectedPerson}
                  onSelectPerson={handlePersonSelect}
                  onFocusTree={focusTreeOnPerson}
                />
              </div>
            )}
          </>
        ) : null}
      </div>
    </PageFade>
  );
}