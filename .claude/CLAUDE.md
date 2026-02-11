# ClayMate Lite - Schema Reference

This document describes the JSON schema format used by ClayMate Lite for copying and pasting Clay table structures.

## Overview

ClayMate Lite exports Clay tables as portable JSON schemas. Column references use names instead of IDs, so schemas can be imported into any table.

**Automatic Waterfall Consolidation:** When exporting, ClayMate automatically detects and consolidates verbose action chains (multiple actions with conditional fallbacks + a picker formula) into native waterfall columns. This reduces complexity from 20+ columns to a single waterfall column.

---

## Schema Structure

```json
{
  "version": "1.0",
  "exportedAt": "2026-01-22T12:00:00.000Z",
  "columnCount": 3,
  "columns": [
    { "index": 0, "name": "Column Name", "type": "text", "typeSettings": {...} },
    { "index": 1, "name": "Another Column", "type": "formula", "typeSettings": {...} }
  ],
  "updates": [
    {
      "target": { "fieldId": "f_existing", "name": "Optional debug name" },
      "type": "formula",
      "typeSettings": { "...": "full replacement object" }
    }
  ]
}
```

| Field | Description |
|-------|-------------|
| `version` | Schema version, always `"1.0"` |
| `exportedAt` | ISO timestamp of export |
| `columnCount` | Number of columns |
| `columns` | Array of column definitions |
| `updates` | Optional array of PATCH operations for existing fields |

---

## Column Types

### Text (Input)

Basic input column for manual data entry or imports.

```json
{
  "index": 0,
  "name": "Website",
  "type": "text",
  "typeSettings": {
    "dataTypeSettings": { "type": "text" }
  }
}
```

### Formula

Calculated column that references other columns or transforms data.

```json
{
  "index": 1,
  "name": "Domain",
  "type": "formula",
  "typeSettings": {
    "formulaText": "DOMAIN({{@Website}})",
    "formulaType": "text",
    "dataTypeSettings": { "type": "text" }
  }
}
```

### Action (Enrichment)

Calls an external API or Clay integration.

```json
{
  "index": 2,
  "name": "Company Data",
  "type": "action",
  "typeSettings": {
    "dataTypeSettings": { "type": "json" },
    "actionKey": "provider-action-name",
    "actionVersion": 1,
    "actionPackageId": "uuid-of-package",
    "inputsBinding": [
      { "name": "domain", "formulaText": "{{@Domain}}" }
    ],
    "authAccountId": "aa_your_account_id"
  }
}
```

**Note:** `authAccountId` must be replaced with your own connected account ID from Clay.

### Source

Data source like webhooks or find companies/people actions.

```json
{
  "index": 0,
  "name": "Webhook",
  "type": "source",
  "typeSettings": {
    "sourceIds": ["s_placeholder"],
    "canCreateRecords": true
  },
  "sourceDetails": [
    {
      "name": "Webhook",
      "type": "webhook",
      "typeSettings": {
        "hasAuth": false,
        "iconType": "Webhook"
      }
    }
  ]
}
```

### Waterfall

Multi-step enrichment chain that tries providers in sequence until one succeeds.

```json
{
  "index": 5,
  "name": "Find work email",
  "type": "waterfall",
  "typeSettings": {
    "requiredInputsBinding": [
      { "name": "full_name", "formulaText": "{{@Full Name}}" },
      { "name": "company_domain", "formulaText": "{{@Domain}}" }
    ],
    "steps": [
      {
        "name": "Apollo Person V2 (search)",
        "actionKey": "apollo-person-v2",
        "actionVersion": 2,
        "actionPackageId": "ap_x8FuMGKk1sYI",
        "inputsBinding": [
          { "name": "first_name", "formulaText": "FIRST_NAME({{full_name}})" },
          { "name": "person_domain", "formulaText": "{{company_domain}}" }
        ],
        "conditionalRunFormulaText": "",
        "outputFormulaText": "{{output}}?.email",
        "useAsCacheKey": false,
        "authAccountId": "aa_xxx"
      }
    ],
    "dataTypeSettings": { "type": "email" }
  }
}
```

**Notes:**
- `requiredInputsBinding` references table columns via `{{@ColumnName}}`
- `steps[].inputsBinding` can reference required inputs by name (`{{full_name}}`) or previous step outputs (`{{output}}`, `{{steps[0].output}}`)
- `authAccountId` values must be replaced with your own connected account IDs

---

## Update Operations (`updates[]`)

Use `updates[]` to modify existing columns by field ID during import. These run after `columns[]` creation.

```json
{
  "updates": [
    {
      "target": {
        "fieldId": "f_abc123",
        "name": "B2B Software Status"
      },
      "type": "action",
      "typeSettings": {
        "actionKey": "use-ai",
        "actionVersion": 1,
        "actionPackageId": "67ba01e9-1898-4e7d-afe7-7ebe24819a57",
        "inputsBinding": [
          { "name": "prompt", "formulaText": "\"New prompt text\"" }
        ],
        "dataTypeSettings": { "type": "json" },
        "authAccountId": "aa_xxx"
      }
    },
    {
      "target": {
        "fieldId": "f_def456",
        "name": "Is Blank"
      },
      "type": "formula",
      "typeSettings": {
        "dataTypeSettings": { "type": "boolean" },
        "formulaType": "text",
        "formulaText": "!!({{@Company Name}} || \"\")"
      }
    }
  ]
}
```

Rules:
- `fieldId` (top-level), `target.fieldId`, or `target.name` is required. If only `target.name` is provided, ClayMate resolves it to a field ID from the table's existing columns.
- `type` and `typeSettings` are required.
- `typeSettings` should be a full replacement object (not partial diff keys).
- Portable references are supported in update payloads and resolved on import:
  - `{{@Column Name}}` -> `{{f_xxx}}`
  - `{{@source:Source Name}}` -> source data field reference

Clay API contract used by the extension:
- `PATCH /v3/tables/{tableId}/fields/{fieldId}`
- Body shape: `{ "type": "...", "typeSettings": { ... }, "name?": "...", "description?": "..." }`

---

## Reference Syntax

| Pattern | Description | Example |
|---------|-------------|---------|
| `{{@Column Name}}` | Reference another column | `{{@Domain}}` |
| `{{@Column}}?.property` | Extract from JSON result | `{{@Enrichment}}?.name` |
| `{{@source:Name}}.prop` | Extract from source data | `{{@source:Webhook}}.email` |

**Important:** Column names are case-sensitive and must match exactly.

---

## Common Formula Functions

| Function | Example |
|----------|---------|
| `DOMAIN(url)` | `DOMAIN({{@Website}})` |
| `UPPER(text)` | `UPPER({{@Name}})` |
| `LOWER(text)` | `LOWER({{@Email}})` |
| `CONCATENATE(a, b)` | `CONCATENATE({{@First}}, " ", {{@Last}})` |
| `IF(cond, then, else)` | `IF({{@Score}} > 50, "Good", "Low")` |
| `COALESCE(a, b)` | `COALESCE({{@Email1}}, {{@Email2}})` |
| `CONTAINS(text, search)` | `CONTAINS({{@Title}}, "CEO")` |
| `LEN(text)` | `LEN({{@Description}})` |

---

## Column Ordering

**Columns must be ordered by dependency.** A column can only reference columns that come before it.

```
✅ Correct order:
0. Website (input)
1. Domain (formula using Website)
2. Enrichment (action using Domain)
3. Company Name (formula using Enrichment)

❌ Wrong order:
0. Company Name (references Enrichment - doesn't exist yet!)
1. Enrichment
```

---

## Tips for Generating Schemas

1. **Start with inputs** - Text columns that receive data
2. **Add transformations** - Formulas that clean or extract data
3. **Then enrichments** - Use waterfall columns for multi-provider enrichment
4. **Finally extractions** - Formulas that pull fields from enrichment results

When generating action columns, use placeholder values for `actionKey`, `actionPackageId`, and `authAccountId`. Users will need to:
- Export an existing table with that integration to get the correct IDs
- Or manually configure the action in Clay after import

---

## Waterfall Columns (IMPORTANT)

**Always use native waterfall columns** when trying multiple providers for the same data type (email, LinkedIn URL, phone, etc.).

### ❌ WRONG: Chained Actions with Conditionals

Do NOT generate individual action columns with cascading `conditionalRunFormulaText`:

```json
// BAD - Creates 28+ columns for what should be 1
{ "type": "action", "name": "Find Email (Hunter)", ... },
{ "type": "action", "name": "Validate Hunter", ... },
{ "type": "action", "name": "Find Email (Apollo)", "conditionalRunFormulaText": "!({{@Find Email (Hunter)}}...)" },
{ "type": "action", "name": "Validate Apollo", ... },
// ... 20 more columns ...
{ "type": "formula", "name": "Work Email", "formulaType": "waterfall", "formulaWaterfall": [...] }
```

Problems with this pattern:
- Creates exponentially complex conditional logic
- Hard to maintain and modify
- Wastes credits if validation logic has bugs
- Formula columns with `formulaType: "waterfall"` only pick values, don't control execution

### ✅ CORRECT: Native Waterfall Column

Use a single `type: "waterfall"` column with `steps[]`:

```json
{
  "index": 5,
  "name": "Work Email",
  "type": "waterfall",
  "typeSettings": {
    "requiredInputsBinding": [
      { "name": "full_name", "formulaText": "{{@Full Name}}" },
      { "name": "company_domain", "formulaText": "{{@Company Domain}}" },
      { "name": "linkedin_url", "formulaText": "{{@LinkedIn URL}}" }
    ],
    "steps": [
      {
        "name": "Hunter",
        "actionKey": "find-email-v2",
        "actionVersion": 1,
        "actionPackageId": "9cfc7721-5c91-423b-a0b0-4cc1f42c6089",
        "inputsBinding": [
          { "name": "full_name", "formulaText": "{{full_name}}" },
          { "name": "domain", "formulaText": "{{company_domain}}" }
        ],
        "outputFormulaText": "{{output}}?.email",
        "authAccountId": "aa_placeholder"
      },
      {
        "name": "Apollo",
        "actionKey": "apollo-person-v2",
        "actionVersion": 2,
        "actionPackageId": "ap_x8FuMGKk1sYI",
        "inputsBinding": [
          { "name": "first_name", "formulaText": "FIRST_NAME({{full_name}})" },
          { "name": "person_domain", "formulaText": "{{company_domain}}" }
        ],
        "outputFormulaText": "{{output}}?.email",
        "authAccountId": "aa_placeholder"
      },
      {
        "name": "Findymail",
        "actionKey": "findymail-find-work-email",
        "actionVersion": 1,
        "actionPackageId": "9515bb04-4267-4074-94eb-653545c3c38f",
        "inputsBinding": [
          { "name": "full_name", "formulaText": "{{full_name}}" },
          { "name": "company_domain", "formulaText": "{{company_domain}}" }
        ],
        "outputFormulaText": "{{output}}?.email",
        "authAccountId": "aa_placeholder"
      }
    ],
    "dataTypeSettings": { "type": "email" }
  }
}
```

### Waterfall Reference Syntax

Inside waterfall steps, references work differently:

| Context | Pattern | Example |
|---------|---------|---------|
| `requiredInputsBinding` | `{{@Column Name}}` | `{{@Full Name}}` |
| `steps[].inputsBinding` | `{{input_name}}` | `{{full_name}}` |
| `steps[].outputFormulaText` | `{{output}}` | `{{output}}?.email` |
| Previous step output | `{{steps[N].output}}` | `{{steps[0].output}}?.verified` |

### When to Use Waterfalls

Use a waterfall column when:
- Finding the same data type (email, LinkedIn, phone) from multiple providers
- Each provider should only run if previous ones failed
- You want Clay to handle the fallback logic automatically

Do NOT use waterfalls for:
- Single-provider enrichments (use action columns)
- Parallel enrichments that should all run (use separate action columns)
- Sequential enrichments where each step builds on the previous (use action columns with dependencies)

---

## Conditional Execution

Action columns can include conditions for when to run:

```json
{
  "typeSettings": {
    "actionKey": "...",
    "conditionalRunFormulaText": "{{@Score}} > 50 && !!{{@Email}}"
  }
}
```

---

## Data Types

The `dataTypeSettings.type` field controls how Clay displays the data:

- `text` - Plain text
- `url` - Clickable link
- `email` - Email format
- `number` - Numeric
- `boolean` - Checkbox
- `json` - JSON object (for enrichment results)
- `select` - Dropdown options

---

## Example: Simple Enrichment Flow

```json
{
  "version": "1.0",
  "columnCount": 4,
  "columns": [
    {
      "index": 0,
      "name": "Website",
      "type": "text",
      "typeSettings": { "dataTypeSettings": { "type": "url" } }
    },
    {
      "index": 1,
      "name": "Domain",
      "type": "formula",
      "typeSettings": {
        "formulaText": "DOMAIN({{@Website}})",
        "formulaType": "text",
        "dataTypeSettings": { "type": "text" }
      }
    },
    {
      "index": 2,
      "name": "Company Enrichment",
      "type": "action",
      "typeSettings": {
        "dataTypeSettings": { "type": "json" },
        "actionKey": "your-enrichment-action",
        "actionVersion": 1,
        "actionPackageId": "your-package-id",
        "inputsBinding": [
          { "name": "domain", "formulaText": "{{@Domain}}" }
        ],
        "authAccountId": "aa_replace_with_yours"
      }
    },
    {
      "index": 3,
      "name": "Company Name",
      "type": "formula",
      "typeSettings": {
        "formulaText": "{{@Company Enrichment}}?.name",
        "formulaType": "text",
        "dataTypeSettings": { "type": "text" }
      }
    }
  ]
}
```
