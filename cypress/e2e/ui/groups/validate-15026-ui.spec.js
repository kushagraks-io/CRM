/// <reference types="cypress" />

import { CHILD, createHousehold, HEAD, SPOUSE } from "../../../support/directory-listing";

const suffix = String(Date.now()).slice(-8);
const familyName = `Validation${suffix}`;
const teacher = `Teacher${suffix}`;
const mother = `Mother${suffix}`;
const student = `Student${suffix}`;
const empty = `NoPhone${suffix}`;
const teacherPhone = "+44 7700 900123";
const studentPhone = "+44 (7700) 900-124";
const motherPhone = "07700 900125";
const familyPhone = "+44 (20) 7946 0123";
const teacherHref = "tel:+447700900123";
const studentHref = "tel:+447700900124";
const motherHref = "tel:07700900125";
const familyHref = "tel:+442079460123";
const widths = [1440, 820, 390];
const themes = ["light", "dark"];

function applyTheme(theme) {
    // Match the attribute used by the application and existing UI validation specs.
    cy.get("html").invoke("attr", "data-bs-theme", theme).should("have.attr", "data-bs-theme", theme);
}
function capture(label) { cy.screenshot(label, { capture: "viewport" }); }

describe("PR 15026 staff UI across viewport and theme", () => {
    const families = [];
    let groupId, ids, emptyId;
    before(() => {
        createHousehold({ name: familyName, homePhone: familyPhone }, [
            { firstName: teacher, lastName: familyName, roleId: HEAD, gender: 1, cellPhone: teacherPhone },
            { firstName: mother, lastName: familyName, roleId: SPOUSE, gender: 2, cellPhone: motherPhone },
            { firstName: student, lastName: familyName, roleId: CHILD, gender: 1, birthDate: "2015-06-15", cellPhone: studentPhone },
        ]).then((household) => { families.push(household.familyId); ids = household.ids; });
        createHousehold({ name: `Empty${suffix}` }, [
            { firstName: empty, lastName: `Empty${suffix}`, roleId: HEAD, gender: 1 },
        ]).then((household) => { families.push(household.familyId); emptyId = household.ids[empty]; });
        cy.makePrivateAdminAPICall("POST", "/api/groups/", { groupName: `UI Calls ${suffix}`, isSundaySchool: true }, 200)
            .then(({ body }) => {
                groupId = body.Id;
                return cy.makePrivateAdminAPICall("GET", `/api/groups/${groupId}/roles`, null, 200);
            }).then(({ body: roles }) => {
                cy.makePrivateAdminAPICall("POST", `/api/groups/${groupId}/addperson/${ids[teacher]}`, {
                    RoleID: roles.find(role => role.OptionName === "Teacher").OptionId,
                }, 200);
                cy.makePrivateAdminAPICall("POST", `/api/groups/${groupId}/addperson/${ids[student]}`, {
                    RoleID: roles.find(role => role.OptionName === "Student").OptionId,
                }, 200);
            });
    });
    after(() => {
        if (groupId) cy.makePrivateAdminAPICall("DELETE", `/api/groups/${groupId}`, null, 200);
        if (families.length) cy.cleanupFamilies(families);
    });
    beforeEach(() => cy.setupStandardSession());

    for (const width of widths) for (const theme of themes) {
        const label = `${width}-${theme}`;
        it(`photo directory ${label}`, () => {
            cy.viewport(width, 900);
            cy.visit("/people/photos?photosOnly=0&perPage=0");
            applyTheme(theme);
            for (const [person, href] of [[student, studentHref], [mother, motherHref]]) {
                cy.get(`#photo-grid a[href$="/people/view/${ids[person]}"]`)
                    .first().closest(".card").within(() => {
                        cy.get('a[href^="tel:"]').should("have.attr", "href", href).and("be.visible");
                        cy.get('a[href^="sms:"]').should("exist");
                    });
            }
            cy.get(`#photo-grid a[href$="/people/view/${emptyId}"]`).first().closest(".card")
                .find('a[href^="tel:"]').should("not.exist");
            cy.get(`#photo-grid a[href$="/people/view/${ids[student]}"]`).first().closest(".card").scrollIntoView();
            capture(`gallery-${label}`);
        });
        it(`Sunday School teacher, roster and details ${label}`, () => {
            cy.viewport(width, 900);
            cy.visit(`/groups/sundayschool/class/${groupId}`);
            applyTheme(theme);
            cy.get(`[data-role="Teacher"][data-person-id="${ids[teacher]}"]`).find('a[href^="tel:"]')
                .should("have.attr", "href", teacherHref).and("be.visible").scrollIntoView();
            capture(`teacher-${label}`);
            const row = `#sundayschool tr[data-person-id="${ids[student]}"]`;
            cy.get(row).should("be.visible").then(($row) => {
                // Responsive DataTables may place hidden columns in an expandable child row.
                if ($row.find("td.dtr-control").length && $row.hasClass("dtr-expanded") === false &&
                    (!$row.find('a[href^="tel:"]:visible').length || !$row.find('[data-bs-toggle="dropdown"]:visible').length)) {
                    cy.wrap($row).find("td.dtr-control").first().click(8, 8);
                }
            });
            for (const [phone, href] of [[studentPhone, studentHref], [teacherPhone, teacherHref], [motherPhone, motherHref]]) {
                cy.get("#sundayschool").find(`a[href="${href}"]`).filter(":visible").should("contain.text", phone);
            }
            cy.get(row).scrollIntoView();
            capture(`roster-${label}`);
            cy.get("#sundayschool").find('[data-bs-toggle="dropdown"]:visible').first().scrollIntoView().click();
            cy.get(`[data-bs-target="#studentModal-${ids[student]}"]:visible`).click();
            cy.get(`#studentModal-${ids[student]}`).should("be.visible").within(() => {
                for (const [phone, href] of [[studentPhone, studentHref],[familyPhone,familyHref],[teacherPhone,teacherHref],[motherPhone,motherHref]]) {
                    cy.contains(`a[href="${href}"]`, phone).should("be.visible");
                }
            });
            capture(`student-details-${label}`);
        });
    }
});

describe("PR 15026 family portal office contact across viewport and theme", () => {
    let savedPhone;
    before(() => cy.getSystemConfig("sChurchPhone").then(value => { savedPhone = value; }));
    after(() => cy.restoreSystemConfig("sChurchPhone", savedPhone));
    for (const width of widths) for (const theme of themes) {
        const label = `${width}-${theme}`;
        it(`portal office link ${label}`, () => {
            cy.viewport(width, 900);
            for (const [phone, href] of [[familyPhone, familyHref],[motherPhone,motherHref],["",null],["---",null]]) {
                cy.setSystemConfig("sChurchPhone", phone);
                // Seed fixture 95 is a member without a family, as in member.portal-no-family.spec.js.
                cy.useMemberSession(95);
                cy.visit("/portal/family");
                applyTheme(theme);
                cy.get("#portal-family-none").should("be.visible");
                if (href) {
                    cy.get("#portal-family-none-phone").should("have.attr","href",href).and("contain.text",phone).and("be.visible");
                } else {
                    cy.get("#portal-family-none-phone").should("not.exist");
                }
                if (phone === familyPhone) capture(`portal-${label}`);
            }
        });
    }
});
