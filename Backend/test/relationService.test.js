"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../src/config/db");
const relationService = require("../src/services/relation.service");

const makePeople = () => [
  {
    Person_Id: 1,
    Family_Id: 10,
    Gender: "Male",
    First_Name: "Arjun",
    Last_Name: "Rao",
  },
  {
    Person_Id: 2,
    Family_Id: 10,
    Gender: "Female",
    First_Name: "Meera",
    Last_Name: "Rao",
  },
];

const makePairRows = () => [
  {
    Relation_Id: 100,
    Person_Id: 1,
    Related_Person_Id: 2,
    Relation_Type: "Brother",
  },
  {
    Relation_Id: 101,
    Person_Id: 2,
    Related_Person_Id: 1,
    Relation_Type: "Sister",
  },
];

function createConnection(options = {}) {
  const calls = [];
  const state = {
    people: options.people ?? makePeople(),
    relations: options.relations ?? [],
    audits: [],
    begins: 0,
    commits: 0,
    rollbacks: 0,
    releases: 0,
    destroys: 0,
    inserts: 0,
    pairSelects: 0,
  };
  let transactionSnapshot = null;

  const connection = {
    async beginTransaction() {
      state.begins += 1;
      transactionSnapshot = {
        relations: state.relations.map((row) => ({ ...row })),
        audits: state.audits.map((row) => ({ ...row })),
      };
    },
    async commit() {
      state.commits += 1;
      transactionSnapshot = null;
    },
    async rollback() {
      state.rollbacks += 1;
      if (transactionSnapshot) {
        state.relations = transactionSnapshot.relations.map((row) => ({ ...row }));
        state.audits = transactionSnapshot.audits.map((row) => ({ ...row }));
        transactionSnapshot = null;
      }
    },
    release() {
      state.releases += 1;
    },
    destroy() {
      state.destroys += 1;
    },
    async execute(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });

      if (normalized.includes("GET_LOCK")) {
        return [[{ acquired: 1 }], []];
      }

      if (normalized.includes("RELEASE_LOCK")) {
        return [[{ released: 1 }], []];
      }

      if (
        normalized.includes("FROM person") &&
        normalized.includes("Person_Id IN (?, ?)")
      ) {
        return [state.people, []];
      }

      if (normalized.includes("INNER JOIN person parent")) {
        return [options.parentRows ?? [], []];
      }

      if (
        normalized.includes("parentId") &&
        normalized.includes("childId") &&
        normalized.includes("FROM family_relation") &&
        normalized.includes("Person_Id IN")
      ) {
        const frontierId = Number(params[0]);
        const rows = typeof options.descendantRows === "function"
          ? options.descendantRows(frontierId)
          : options.descendantRows ?? [];
        return [rows, []];
      }

      if (
        normalized.includes("FROM family_relation") &&
        normalized.includes("LIMIT 1 FOR UPDATE") &&
        normalized.includes("Relation_Id = ?")
      ) {
        const row = state.relations.find(
          (item) => Number(item.Relation_Id) === Number(params[0]),
        );
        return [row ? [row] : [], []];
      }

      if (
        normalized.includes("FROM family_relation") &&
        normalized.includes("Person_Id = ? AND Related_Person_Id = ?") &&
        normalized.includes("ORDER BY Relation_Id ASC") &&
        normalized.includes("FOR UPDATE")
      ) {
        state.pairSelects += 1;
        const [personA, relatedA, personB, relatedB] = params.map(Number);
        const rows = state.relations.filter(
          (item) =>
            (Number(item.Person_Id) === personA &&
              Number(item.Related_Person_Id) === relatedA) ||
            (Number(item.Person_Id) === personB &&
              Number(item.Related_Person_Id) === relatedB),
        );
        return [rows.map((item) => ({ ...item })), []];
      }

      if (
        normalized.includes("FROM family_relation") &&
        normalized.includes("Person_Id = ? AND Related_Person_Id = ?") &&
        normalized.includes("LIMIT 1 FOR UPDATE")
      ) {
        const [personA, relatedA, personB, relatedB] = params.map(Number);
        const rows = state.relations.filter(
          (item) =>
            (Number(item.Person_Id) === personA &&
              Number(item.Related_Person_Id) === relatedA) ||
            (Number(item.Person_Id) === personB &&
              Number(item.Related_Person_Id) === relatedB),
        );
        return [rows.slice(0, 1), []];
      }

      if (normalized.startsWith("INSERT INTO family_relation_audit")) {
        if (options.failAudit) {
          throw new Error("Simulated audit insert failure");
        }
        state.audits.push({ sql: normalized, params });
        return [{ insertId: state.audits.length }, []];
      }

      if (normalized.startsWith("INSERT INTO family_relation")) {
        state.inserts += 1;
        if (options.failRelationInsertNumber === state.inserts) {
          throw new Error("Simulated relationship insert failure");
        }
        const row = {
          Relation_Id: options.nextRelationId
            ? options.nextRelationId + state.inserts - 1
            : 100 + state.inserts,
          Person_Id: Number(params[0]),
          Related_Person_Id: Number(params[1]),
          Relation_Type: params[2],
        };
        state.relations.push(row);
        return [{ insertId: row.Relation_Id, affectedRows: 1 }, []];
      }

      if (normalized.startsWith("UPDATE family_relation")) {
        if (normalized.includes("SET Relation_Type = ?")) {
          const [relationType, relationId] = params;
          const row = state.relations.find(
            (item) => Number(item.Relation_Id) === Number(relationId),
          );
          if (row) row.Relation_Type = relationType;
          return [{ affectedRows: row ? 1 : 0 }, []];
        }
        if (normalized.includes("SET Person_Id = ?")) {
          const [personId, relatedPersonId, relationType, relationId] = params;
          const row = state.relations.find(
            (item) => Number(item.Relation_Id) === Number(relationId),
          );
          if (row) {
            row.Person_Id = Number(personId);
            row.Related_Person_Id = Number(relatedPersonId);
            row.Relation_Type = relationType;
          }
          return [{ affectedRows: row ? 1 : 0 }, []];
        }
      }

      if (normalized.startsWith("DELETE FROM family_relation")) {
        if (normalized.includes("Relation_Id IN")) {
          const ids = params.map(Number);
          const before = state.relations.length;
          state.relations = state.relations.filter(
            (item) => !ids.includes(Number(item.Relation_Id)),
          );
          return [{ affectedRows: before - state.relations.length }, []];
        }
        if (normalized.includes("Person_Id = ? AND Related_Person_Id = ?")) {
          const [personA, relatedA, personB, relatedB] = params.map(Number);
          const before = state.relations.length;
          state.relations = state.relations.filter(
            (item) =>
              !(
                (Number(item.Person_Id) === personA &&
                  Number(item.Related_Person_Id) === relatedA) ||
                (Number(item.Person_Id) === personB &&
                  Number(item.Related_Person_Id) === relatedB)
              ),
          );
          return [{ affectedRows: before - state.relations.length }, []];
        }
      }

      throw new Error(`Unexpected SQL in relation service test: ${normalized}`);
    },
  };

  return { connection, calls, state };
}

function installConnection(t, options = {}) {
  const originalGetConnection = pool.getConnection;
  const fake = createConnection(options);
  pool.getConnection = async () => fake.connection;
  t.after(() => {
    pool.getConnection = originalGetConnection;
  });
  return fake;
}

test("addRelation creates the requested row and gender-correct reciprocal row in one transaction", async (t) => {
  const fake = installConnection(t);

  const result = await relationService.addRelation(1, {
    relatedPersonId: 2,
    relationType: "Brother",
  });

  assert.equal(result.personId, 1);
  assert.equal(result.relatedPersonId, 2);
  assert.deepEqual(result.relation, {
    relationId: 101,
    relationType: "Brother",
  });
  assert.deepEqual(result.reverseRelation, {
    relationId: 102,
    relationType: "Sister",
  });

  const inserts = fake.calls.filter((item) =>
    item.sql.startsWith("INSERT INTO family_relation"),
  );
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts[0].params, [1, 2, "Brother"]);
  assert.deepEqual(inserts[1].params, [2, 1, "Sister"]);
  assert.equal(fake.state.begins, 1);
  assert.equal(fake.state.commits, 1);
  assert.equal(fake.state.rollbacks, 0);
  assert.equal(fake.state.releases, 1);
});

test("addRelation rejects an existing pair without inserting duplicate reciprocal rows", async (t) => {
  const fake = installConnection(t, {
    relations: [
      {
        Relation_Id: 90,
        Person_Id: 2,
        Related_Person_Id: 1,
        Relation_Type: "Sister",
      },
    ],
  });

  await assert.rejects(
    relationService.addRelation(1, {
      relatedPersonId: 2,
      relationType: "Brother",
    }),
    (error) => error.statusCode === 409 && /already exists/i.test(error.message),
  );

  assert.equal(fake.state.inserts, 0);
  assert.equal(fake.state.commits, 0);
  assert.equal(fake.state.rollbacks, 1);
  assert.equal(fake.state.releases, 1);
});

test("addRelation rolls back the forward insert when the reciprocal insert fails", async (t) => {
  const fake = installConnection(t, { failRelationInsertNumber: 2 });

  await assert.rejects(
    relationService.addRelation(1, {
      relatedPersonId: 2,
      relationType: "Brother",
    }),
    /Simulated relationship insert failure/,
  );

  assert.equal(fake.state.inserts, 2);
  assert.equal(fake.state.commits, 0);
  assert.equal(fake.state.rollbacks, 1);
  assert.equal(fake.state.relations.length, 0, "the failed transaction must not retain the forward row");
  assert.equal(fake.state.releases, 1);
});

test("addRelation validates parent-child graph and creates a gender-correct child reverse label", async (t) => {
  const fake = installConnection(t, {
    people: [
      { ...makePeople()[0], Gender: "Male" },
      { ...makePeople()[1], Gender: "Female" },
    ],
  });

  const result = await relationService.addRelation(1, {
    relatedPersonId: 2,
    relationType: "Father",
  });

  assert.equal(result.relation.relationType, "Father");
  assert.equal(result.reverseRelation.relationType, "Daughter");
  assert.equal(fake.state.commits, 1);
  assert.equal(fake.state.rollbacks, 0);
  assert(fake.calls.some((item) => item.sql.includes("GET_LOCK")));
  assert(fake.calls.some((item) => item.sql.includes("RELEASE_LOCK")));
});

test("addRelation rejects an ancestry cycle and releases the graph lock", async (t) => {
  const fake = installConnection(t, {
    descendantRows: (frontierId) => {
      if (frontierId === 2) return [{ parentId: 2, childId: 3 }];
      if (frontierId === 3) return [{ parentId: 3, childId: 1 }];
      return [];
    },
  });

  await assert.rejects(
    relationService.addRelation(1, {
      relatedPersonId: 2,
      relationType: "Father",
    }),
    (error) => error.statusCode === 409 && /ancestry cycle/i.test(error.message),
  );

  assert.equal(fake.state.inserts, 0);
  assert.equal(fake.state.commits, 0);
  assert.equal(fake.state.rollbacks, 1);
  assert.equal(fake.state.releases, 1);
  assert(fake.calls.some((item) => item.sql.includes("RELEASE_LOCK")));
});

test("updateRelation updates both directions and writes an audit snapshot in one transaction", async (t) => {
  const fake = installConnection(t, { relations: makePairRows() });

  const result = await relationService.updateRelation(
    100,
    {
      personId: 1,
      relatedPersonId: 2,
      relationType: "Husband-Wife",
      reason: "Correcting the relationship type",
    },
    { userId: 7, role: "Admin" },
  );

  assert.equal(result.relationType, "Husband-Wife");
  assert.equal(result.reverseRelationType, "Wife-Husband");
  assert.deepEqual(
    fake.state.relations.map((row) => [row.Person_Id, row.Related_Person_Id, row.Relation_Type]),
    [
      [1, 2, "Husband-Wife"],
      [2, 1, "Wife-Husband"],
    ],
  );

  assert.equal(fake.state.audits.length, 1);
  assert.equal(fake.state.audits[0].params[0], "UPDATE");
  assert.equal(fake.state.audits[0].params[8], "Correcting the relationship type");
  assert.equal(fake.state.begins, 1);
  assert.equal(fake.state.commits, 1);
  assert.equal(fake.state.rollbacks, 0);
  assert.equal(fake.state.releases, 1);
  assert(
    fake.calls.some((item) => item.sql.includes("RELEASE_LOCK")),
    "parent graph advisory lock should be released",
  );
});

test("updateRelation rolls back relationship changes when its audit insert fails", async (t) => {
  const fake = installConnection(t, {
    relations: makePairRows(),
    failAudit: true,
  });

  await assert.rejects(
    relationService.updateRelation(
      100,
      {
        personId: 1,
        relatedPersonId: 2,
        relationType: "Husband-Wife",
        reason: "Correcting the relationship type",
      },
      { userId: 7, role: "Admin" },
    ),
    /Simulated audit insert failure/,
  );

  assert.equal(fake.state.commits, 0);
  assert.equal(fake.state.rollbacks, 1);
  assert.deepEqual(
    fake.state.relations.map((row) => row.Relation_Type),
    ["Brother", "Sister"],
    "both relationship directions must remain unchanged after rollback",
  );
  assert.equal(fake.state.releases, 1);
  assert(
    fake.calls.some((item) => item.sql.includes("RELEASE_LOCK")),
    "parent graph advisory lock should be released after rollback",
  );
});

test("deleteRelation removes both directions and records the prior pair in correction history", async (t) => {
  const fake = installConnection(t, { relations: makePairRows() });

  const result = await relationService.deleteRelation(
    100,
    { reason: "Removing an incorrect relationship" },
    { userId: 7, role: "Admin" },
  );

  assert.equal(result.relationId, 100);
  assert.equal(result.personId, 1);
  assert.equal(result.relatedPersonId, 2);
  assert.equal(fake.state.relations.length, 0);
  assert.equal(fake.state.audits.length, 1);

  const audit = fake.state.audits[0].params;
  assert.equal(audit[0], "DELETE");
  assert.equal(audit[1], 100);
  assert.equal(audit[8], "Removing an incorrect relationship");
  assert.deepEqual(JSON.parse(audit[6]), [
    { relationId: 100, personId: 1, relatedPersonId: 2, relationType: "Brother" },
    { relationId: 101, personId: 2, relatedPersonId: 1, relationType: "Sister" },
  ]);
  assert.equal(audit[7], null);

  assert.equal(fake.state.begins, 1);
  assert.equal(fake.state.commits, 1);
  assert.equal(fake.state.rollbacks, 0);
  assert.equal(fake.state.releases, 1);
});

test("deleteRelation rolls back removal when the audit insert fails", async (t) => {
  const originalRows = makePairRows();
  const fake = installConnection(t, {
    relations: originalRows,
    failAudit: true,
  });

  await assert.rejects(
    relationService.deleteRelation(
      100,
      { reason: "Removing an incorrect relationship" },
      { userId: 7, role: "Admin" },
    ),
    /Simulated audit insert failure/,
  );

  assert.equal(fake.state.commits, 0);
  assert.equal(fake.state.rollbacks, 1);
  assert.deepEqual(
    fake.state.relations.map((row) => row.Relation_Id),
    [100, 101],
    "both reciprocal records must remain after rollback",
  );
  assert.equal(fake.state.releases, 1);
});

test("deleteRelation requires an Admin actor and a valid reason before opening a transaction", async (t) => {
  const fake = installConnection(t);

  await assert.rejects(
    relationService.deleteRelation(
      100,
      { reason: "Valid removal reason" },
      { userId: 7, role: "User" },
    ),
    (error) => error.statusCode === 403,
  );

  await assert.rejects(
    relationService.deleteRelation(
      100,
      { reason: "bad" },
      { userId: 7, role: "Admin" },
    ),
    /between 5 and 500 characters/i,
  );

  assert.equal(fake.state.begins, 0);
  assert.equal(fake.state.releases, 0);
});
