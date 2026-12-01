const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user: cannot read or write chats", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("chats").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("chats").doc("chat_1").set({
      userId: ALICE_UID,
      title: "Hello",
      messagesJson: "[]",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Authenticated owner: valid create, list, partial update, and delete succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const chatRef = aliceDb.collection("users").doc(ALICE_UID).collection("chats").doc("chat_1");

  await assertSucceeds(
    chatRef.set({
      userId: ALICE_UID,
      title: "Check weather",
      messagesJson: JSON.stringify([{ id: "1", sender: "user", text: "Hello", timestamp: 1000 }]),
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("chats").orderBy("updatedAt", "desc").get()
  );

  await assertSucceeds(
    chatRef.update({
      title: "Renamed chat",
      messagesJson: JSON.stringify([{ id: "1", sender: "user", text: "Updated", timestamp: 2000 }]),
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject extra @DocumentId key or immutable createdAt change
  await assertFails(
    chatRef.update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("chats").doc("chat_2").set({
      id: "chat_2",
      userId: ALICE_UID,
      title: "Invalid extra id field",
      messagesJson: "[]",
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(chatRef.delete());
});

test("Authenticated user: cannot read or modify another user's chats", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const created = new Date(Date.now() - 10000);
    await context.firestore().collection("users").doc(BOB_UID).collection("chats").doc("bob_chat").set({
      userId: BOB_UID,
      title: "Bob's Secret Chat",
      messagesJson: "[]",
      createdAt: created,
      updatedAt: created,
    });
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobChatAsAlice = aliceDb.collection("users").doc(BOB_UID).collection("chats").doc("bob_chat");

  await assertFails(bobChatAsAlice.get());
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("chats").get());
  await assertFails(
    bobChatAsAlice.update({
      title: "Hijacked",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(bobChatAsAlice.delete());
});
