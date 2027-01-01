/// <reference types="cypress" />

import { saveEditorRoles, finishRolesUpgrade, restoreRolesUpgrade, setLegacySwitches } from "../../support/user-access";

// noperm.user (901) holds nothing, so each block gives it exactly one kind of access.
// locale-admin (906) is a V1 administrator with no role, so it proves the legacy fallback.
const STAFF = "zero-permission-staff";
const STAFF_ID = 901;
const LEGACY_ADMIN_ID = 906;
const ROLE = "Cy group settings role";
const EDITOR = "/admin/system/options?mode=grptypes";
const SUNDAY_SCHOOL = "Sunday School Class";

let upgrade;

const submitForm = (page, action, fields) =>
    cy.request(page).then(({ body }) => {
        const token = Cypress.$(new DOMParser().parseFromString(body, "text/html")).find("#roleEditorForm input[name=csrf_token]").val();
        cy.request({
            method: "POST",
            url: action,
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams([["csrf_token", token], ...fields]).toString(),
            followRedirect: false,
        })
            .its("status")
            .should("eq", 302);
    });

const roleKeys = () => {
    cy.setupAdminSession({ forceLogin: true });
    return cy.request("/admin/system/roles").then(({ body }) =>
        Cypress.$(new DOMParser().parseFromString(body, "text/html"))
            .find('[data-cy="role"]')
            .filter((_, card) => card.textContent.includes(ROLE))
            .map((_, card) => card.dataset.role)
            .get(),
    );
};

const removeRole = () => {
    saveEditorRoles(STAFF_ID, []);
    roleKeys().then((keys) => {
        for (const key of keys) {
            submitForm(`/admin/system/roles/${key}/edit`, `/admin/system/roles/${key}/delete`, []);
        }
    });
};

const giveCustomRole = (area) => {
    removeRole();
    submitForm("/admin/system/roles/new", "/admin/system/roles/new", [
        ["name", ROLE],
        ["roles[]", area],
    ]);
    roleKeys().then(([key]) => saveEditorRoles(STAFF_ID, [key]));
};

const enterRolesOnly = () =>
    finishRolesUpgrade().then((state) => {
        upgrade = state;
        cy.personaAPICall("core-administrator", "POST", "/admin/api/system/config/sAuthorizationMode", { value: "roles-only" });
    });

// Queued, not called while the test is still lining commands up: upgrade is set
// only after finishRolesUpgrade resolves.
const leaveRolesOnly = () => {
    cy.then(() => {
        if (!upgrade) {
            return;
        }
        const state = upgrade;
        upgrade = undefined;
        restoreRolesUpgrade(state);
    });
};

const rowByName = (name) =>
    cy.get("#optionsTable tbody .option-name-input").filter((_, input) => input.value === name).closest("tr");

const typeNames = () =>
    cy.get("#optionsTable tbody .option-name-input").then(($inputs) => [...$inputs].map((input) => input.value));

const openEditor = (allowed) => {
    cy.setupPersonaSession(STAFF);
    cy.request({ url: EDITOR, followRedirect: false }).then(({ status, headers, body }) => {
        if (allowed) {
            expect(status).to.eq(200);
            expect(body).to.contain("Group Types Editor");
        } else {
            expect(status).to.eq(302);
            expect(headers.location).to.contain("/v2/access-denied");
        }
    });
    if (allowed) {
        cy.visit(EDITOR);
        cy.contains("Group Types Editor").should("be.visible");
    } else {
        cy.visit(EDITOR, { failOnStatusCode: false });
        cy.location("pathname").should("contain", "/v2/access-denied");
    }
    cy.visit("/dashboard");
    cy.get('.navbar-vertical a[href$="/admin/system/options?mode=grptypes"]').should(allowed ? "exist" : "not.exist");
};

const saveGroupType = () => {
    const name = `Cy type ${Date.now()}`;
    const renamed = `${name} renamed`;
    cy.setupPersonaSession(STAFF);
    cy.visit(EDITOR);
    cy.contains("Group Types Editor").should("be.visible");
    typeNames().should("include", SUNDAY_SCHOOL);
    cy.get("#newOptionName").clear().type(name);
    cy.intercept("POST", "**/admin/api/options/3").as("addType");
    cy.get("#addOptionBtn").click();
    cy.wait("@addType").its("response.statusCode").should("eq", 200);
    cy.reload();
    rowByName(name).should("exist");

    rowByName(name).find(".option-name-input").clear().type(renamed);
    cy.intercept("PATCH", "**/admin/api/options/3/*").as("saveType");
    cy.get("#saveChangesBtn").click();
    cy.wait("@saveType").its("response.statusCode").should("eq", 200);
    cy.reload();
    rowByName(renamed).should("exist");

    rowByName(renamed).find('[data-bs-toggle="dropdown"]').click();
    rowByName(renamed).find(".delete-btn").click();
    cy.intercept("DELETE", "**/admin/api/options/3/*").as("deleteType");
    cy.get(".bootbox .bootbox-accept").click();
    cy.wait("@deleteType").its("response.statusCode").should("eq", 200);
    cy.reload();
    typeNames().should("include", SUNDAY_SCHOOL).and("not.include", renamed);
};

const refuseOtherAdmin = () => {
    cy.setupPersonaSession(STAFF);
    for (const page of [
        "/admin/system/users",
        "/admin/system/options?mode=grproles",
        "/admin/system/options?mode=famroles",
        "/admin/system/options?mode=classes",
        "/people/properties/g",
    ]) {
        cy.request({ url: page, followRedirect: false }).then(({ status, headers }) => {
            expect(status, page).to.eq(302);
            expect(headers.location, page).to.contain("/v2/access-denied");
        });
    }
    cy.personaAPICall(STAFF, "GET", "/admin/api/options/3", null, 200);
    cy.personaAPICall(STAFF, "GET", "/admin/api/options/1", null, 403);
    cy.personaAPICall(STAFF, "POST", "/admin/api/options/1", { name: "Cy must not create" }, 403);
    cy.personaAPICall(STAFF, "POST", "/admin/api/options/2", { name: "Cy must not create" }, 403);
    cy.personaAPICall(STAFF, "POST", "/admin/api/options/3/4/default", {}, 403);
    cy.personaAPICall(STAFF, "GET", "/admin/api/system/config/sChurchName", null, 403);
};

const cleanupTypes = () => {
    cy.setupAdminSession({ forceLogin: true });
    cy.makePrivateAdminAPICall("GET", "admin/api/options/3", null, 200).then((resp) => {
        resp.body
            .filter((option) => String(option.optionName).startsWith("Cy type "))
            .forEach((option) => {
                cy.makePrivateAdminAPICall("DELETE", `admin/api/options/3/${option.optionId}?mode=grptypes`, null, [200, 404]);
            });
    });
};

describe("Who can open the Group Types Editor", () => {
    after(() => {
        leaveRolesOnly();
        cleanupTypes();
        removeRole();
    });

    it("lets an administrator open it", () => {
        cy.setupAdminSession();
        cy.visit(EDITOR);
        cy.contains("Group Types Editor").should("be.visible");
        cy.get("#optionsTable .option-name-input").should("have.length.greaterThan", 0);
    });

    it("opens and saves it with only Groups: Settings, and nothing else an administrator can open", () => {
        giveCustomRole("groups.settings");
        openEditor(true);
        saveGroupType();
        refuseOtherAdmin();
    });

    it("refuses it to People: Edit, Groups: Manage, and a login with no role", () => {
        giveCustomRole("people.edit");
        openEditor(false);
        giveCustomRole("groups.manage");
        openEditor(false);
        cy.setupPersonaSession(STAFF);
        cy.visit("/groups/dashboard");
        cy.get('a[href$="/admin/system/options?mode=grptypes"]').should("not.exist");
        removeRole();
        openEditor(false);
    });

    it("keeps it open for a legacy administrator while old permissions still apply", () => {
        cy.setupLoginSession("v1-admin-group-types", "locale-admin@churchcrm.test", "changeme", { forceLogin: true });
        cy.visit(EDITOR);
        cy.contains("Group Types Editor").should("be.visible");
    });

    describe("on roles only", () => {
        afterEach(() => leaveRolesOnly());

        it("opens and saves it with only Groups: Settings", () => {
            giveCustomRole("groups.settings");
            enterRolesOnly();
            openEditor(true);
            saveGroupType();
            refuseOtherAdmin();
        });

        it("refuses it to People: Edit, Groups: Manage, and a login with no role", () => {
            giveCustomRole("people.edit");
            enterRolesOnly();
            openEditor(false);
            leaveRolesOnly();

            giveCustomRole("groups.manage");
            enterRolesOnly();
            openEditor(false);
            leaveRolesOnly();

            removeRole();
            enterRolesOnly();
            openEditor(false);
        });

        it("refuses it to a legacy administrator", () => {
            enterRolesOnly();
            setLegacySwitches(LEGACY_ADMIN_ID, { admin: true });
            cy.setupLoginSession("v1-admin-group-types-roles-only", "locale-admin@churchcrm.test", "changeme", { forceLogin: true });
            cy.request({ url: EDITOR, followRedirect: false }).then(({ status, headers }) => {
                expect(status).to.eq(302);
                expect(headers.location).to.contain("/v2/access-denied");
            });
            cy.visit(EDITOR, { failOnStatusCode: false });
            cy.location("pathname").should("contain", "/v2/access-denied");
        });
    });
});
