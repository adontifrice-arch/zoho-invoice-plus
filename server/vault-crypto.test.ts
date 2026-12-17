import assert from "node:assert/strict";
import { parseVaultDraft } from "../shared/vault.js";
import { openText, sealText } from "./vault-crypto.js";

const secret = "session-secret-for-vault-test";
const sealed = sealText("iban-secret", secret);
assert.equal(openText(sealed, secret), "iban-secret");
assert.throws(() => openText(sealed, "other-secret"));

const card = parseVaultDraft({ type: "card", name: "Amex", cardholder: "Ada", number: "4111 1111 1111 1111", expiry: "12/28", cvv: "123", pin: "1234", zip: "75001" });
assert.equal(card.number.includes("4111"), true);
assert.equal(card.cvv, "123");
assert.throws(() => parseVaultDraft({ type: "card", name: "Amex", expiry: "2028-12" }));

const bank = parseVaultDraft({ type: "bank", name: "Compte", iban: "fr00 test", bic: "abco" });
assert.equal(bank.iban, "FR00TEST");
assert.equal(bank.bic, "ABCO");

console.log("vault ok");
