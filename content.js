/**
 * ClayMate DD - Chrome Extension
 * Copy and paste table schemas between Clay tables
 * DealDeploy fork with waterfall support
 */

(function() {
  'use strict';

  // ===========================================
  // CONFIGURATION
  // ===========================================

  const API_BASE = 'https://api.clay.com/v3';

  // ===========================================
  // UTILITY FUNCTIONS
  // ===========================================

  /**
   * Detect selected columns by looking for column headers with text-white class
   */
  function getSelectedColumns() {
    const allElements = document.querySelectorAll('[class*="text-white"]');
    const selectedColumns = [];

    allElements.forEach(el => {
      const text = el.textContent?.trim();
      const rect = el.getBoundingClientRect();
      if (text && text.length < 50 && rect.top < 200 && rect.top > 100) {
        selectedColumns.push({
          name: text,
          position: Math.round(rect.left)
        });
      }
    });

    selectedColumns.sort((a, b) => a.position - b.position);
    return selectedColumns.map(c => c.name);
  }

  /**
   * Extract table and view IDs from current URL
   */
  function getTableContext() {
    const url = window.location.href;
    const tableMatch = url.match(/tables\/(t_[a-zA-Z0-9]+)/);
    const viewMatch = url.match(/views\/(gv_[a-zA-Z0-9]+)/);
    const workspaceMatch = url.match(/workspaces\/(\d+)/);

    return {
      tableId: tableMatch ? tableMatch[1] : null,
      viewId: viewMatch ? viewMatch[1] : null,
      workspaceId: workspaceMatch ? workspaceMatch[1] : null,
      isTablePage: !!tableMatch
    };
  }

  /**
   * Make authenticated API request to Clay
   */
  async function clayApi(endpoint, options = {}) {
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-Clay-Frontend-Version': window.clay_version || 'unknown',
        ...options.headers
      }
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: response.statusText }));
      console.error('[ClayMate DD] API Error:', {
        endpoint,
        status: response.status,
        error
      });
      throw new Error(error.message || `API error: ${response.status}`);
    }

    return response.json();
  }

  // ===========================================
  // SOURCE OPERATIONS
  // ===========================================

  async function fetchSourceDetails(sourceId) {
    return clayApi(`/sources/${sourceId}`);
  }

  async function createSource(workspaceId, tableId, sourceConfig) {
    const payload = {
      workspaceId: parseInt(workspaceId, 10),
      tableId,
      name: sourceConfig.name,
      type: sourceConfig.type || 'v3-action',
      typeSettings: sourceConfig.typeSettings
    };

    console.log(`[ClayMate DD] Creating source "${sourceConfig.name}"`);

    return clayApi(`/sources`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async function createWaterfall(tableId, waterfallConfig) {
    console.log('[ClayMate DD] Waterfall config received:', JSON.stringify(waterfallConfig, null, 2));

    // Transform portable schema format (steps) to Clay API format (waterfallConfigs)
    const steps = waterfallConfig.steps || [];

    if (steps.length === 0) {
      throw new Error('Waterfall must have at least one step');
    }

    const waterfallConfigs = steps.map(step => {
      // Transform inputsBinding: replace {{input_name}} with actual field IDs from requiredInputsBinding
      const transformedInputsBinding = (step.inputsBinding || []).map(binding => {
        let formulaText = binding.formulaText || '';

        // Replace any {{input_name}} references with the actual field reference
        // from requiredInputsBinding
        for (const reqInput of (waterfallConfig.requiredInputsBinding || [])) {
          const pattern = new RegExp(`\\{\\{${reqInput.name}\\}\\}`, 'g');
          formulaText = formulaText.replace(pattern, reqInput.formulaText);
        }

        return {
          name: binding.name,
          formulaText
        };
      });

      const config = {
        type: 'actionConfig',
        name: step.name || 'Step',
        actionKey: step.actionKey,
        actionPackageId: step.actionPackageId,
        inputsBinding: transformedInputsBinding
      };

      // Include attributePath if specified (e.g., "email" for email waterfalls)
      if (step.attributePath) {
        config.attributePath = step.attributePath;
      } else if (step.outputFormulaText) {
        // Extract from outputFormulaText like "{{output}}?.email" -> "email"
        // or "{{output}}?.data?.email" -> "data?.email"
        const match = step.outputFormulaText.match(/\{\{output\}\}\?\.(.+)$/);
        if (match) {
          config.attributePath = match[1];
        }
      }

      // Include authAccountId if user provided a real one
      if (step.authAccountId && step.authAccountId.startsWith('aa_') && !step.authAccountId.includes('placeholder')) {
        config.authAccountId = step.authAccountId;
      }

      return config;
    });

    // Build inputCombination: map each required input to actions that use it
    // This tells Clay which actions consume which inputs
    const inputCombination = (waterfallConfig.requiredInputsBinding || []).map(reqInput => {
      // Find all actions that use this input
      const actionIds = steps
        .filter(step => {
          // Check if this step uses this required input
          return (step.inputsBinding || []).some(binding => {
            // The binding's formulaText contains a reference to this input name
            return binding.formulaText && binding.formulaText.includes(`{{${reqInput.name}}}`);
          });
        })
        .map(step => `${step.actionPackageId}/${step.actionKey}`);

      return {
        actionIds,
        inputSemanticType: reqInput.name
      };
    });

    const payload = {
      waterfallFieldName: waterfallConfig.name,
      waterfallGroupName: waterfallConfig.name,
      requiredInputsBinding: waterfallConfig.requiredInputsBinding || [],
      inputCombination,
      waterfallConfigs,
      runAsButton: false,
      attributionData: { created_from: 'claymate_dd_extension' }
    };

    // Optional native validation and waterfall behavior controls
    if (waterfallConfig.safeToSend !== undefined) {
      payload.safeToSend = waterfallConfig.safeToSend;
    }
    if (waterfallConfig.requireValidationSuccess !== undefined) {
      payload.requireValidationSuccess = waterfallConfig.requireValidationSuccess;
    }
    if (waterfallConfig.validationActionConfig) {
      payload.validationActionConfig = waterfallConfig.validationActionConfig;
    }
    if (waterfallConfig.includeCatchAll !== undefined) {
      payload.includeCatchAll = waterfallConfig.includeCatchAll;
    }
    if (waterfallConfig.excludeDisposable !== undefined) {
      payload.excludeDisposable = waterfallConfig.excludeDisposable;
    }
    if (waterfallConfig.excludeRoleBased !== undefined) {
      payload.excludeRoleBased = waterfallConfig.excludeRoleBased;
    }
    if (waterfallConfig.maxConsecutiveIdenticalNotFound !== undefined) {
      payload.maxConsecutiveIdenticalNotFound = waterfallConfig.maxConsecutiveIdenticalNotFound;
    }
    if (waterfallConfig.truncateOutput !== undefined) {
      payload.truncateOutput = waterfallConfig.truncateOutput;
    }
    if (waterfallConfig.attributeEnum) {
      payload.attributeEnum = waterfallConfig.attributeEnum;
    }
    if (waterfallConfig.hideFromViews !== undefined) {
      payload.hideFromViews = waterfallConfig.hideFromViews;
    }
    if (waterfallConfig.createDataProviderField !== undefined) {
      payload.createDataProviderField = waterfallConfig.createDataProviderField;
    }
    if (waterfallConfig.mobilePhoneOnly !== undefined) {
      payload.mobilePhoneOnly = waterfallConfig.mobilePhoneOnly;
    }

    console.log(`[ClayMate DD] Creating waterfall "${waterfallConfig.name}" with ${waterfallConfigs.length} steps`);
    console.log('[ClayMate DD] API payload:', JSON.stringify(payload, null, 2));

    return clayApi(`/tables/${tableId}/waterfall/v2`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  // ===========================================
  // WATERFALL CONSOLIDATION
  // ===========================================

  /**
   * Detect and consolidate chained action columns into native waterfall columns.
   * This transforms the verbose pattern of individual actions + conditionals + picker formula
   * into a single waterfall column with steps[].
   */
  function consolidateWaterfalls(columns) {
    const waterfallGroups = detectWaterfallGroups(columns);

    if (waterfallGroups.length === 0) {
      return columns;
    }

    console.log(`[ClayMate DD] Found ${waterfallGroups.length} waterfall group(s) to consolidate`);

    // Build set of column indexes to remove
    const indexesToRemove = new Set();
    const consolidatedWaterfalls = [];

    for (const group of waterfallGroups) {
      // Mark all columns in this group for removal
      for (const col of group.actionColumns) {
        indexesToRemove.add(col.index);
      }
      for (const col of group.validateColumns) {
        indexesToRemove.add(col.index);
      }
      indexesToRemove.add(group.pickerFormula.index);

      // Build the consolidated waterfall column
      const waterfall = buildConsolidatedWaterfall(group);
      consolidatedWaterfalls.push({
        waterfall,
        insertAtIndex: group.actionColumns[0].index
      });
    }

    // Filter out removed columns and insert waterfalls
    let result = columns.filter(col => !indexesToRemove.has(col.index));

    // Insert consolidated waterfalls at appropriate positions
    for (const { waterfall, insertAtIndex } of consolidatedWaterfalls) {
      // Find the right position (after columns that should come before it)
      const insertPos = result.findIndex(col => col.index > insertAtIndex);
      if (insertPos === -1) {
        result.push(waterfall);
      } else {
        result.splice(insertPos, 0, waterfall);
      }
    }

    // Re-index columns
    result = result.map((col, idx) => ({ ...col, index: idx }));

    console.log(`[ClayMate DD] Consolidated ${columns.length} columns to ${result.length} columns`);

    return result;
  }

  /**
   * Detect waterfall patterns in the column list.
   * Returns groups of columns that should be consolidated.
   */
  function detectWaterfallGroups(columns) {
    const groups = [];

    // Find formula columns with formulaType: "waterfall" (the picker formulas)
    const pickerFormulas = columns.filter(col =>
      col.type === 'formula' &&
      col.typeSettings?.formulaType === 'waterfall' &&
      col.typeSettings?.formulaWaterfall?.length > 1
    );

    for (const picker of pickerFormulas) {
      const group = analyzeWaterfallGroup(picker, columns);
      if (group && group.actionColumns.length >= 2) {
        groups.push(group);
      }
    }

    return groups;
  }

  /**
   * Analyze a picker formula to find all its related action/validate columns.
   */
  function analyzeWaterfallGroup(pickerFormula, columns) {
    const waterfallFormulas = pickerFormula.typeSettings.formulaWaterfall;
    const actionColumns = [];
    const validateColumns = [];
    const outputPaths = [];

    // Extract column references from each waterfall formula entry
    for (const entry of waterfallFormulas) {
      const formula = entry.formula;

      // Extract primary column reference: {{@Column Name}}
      const colRefs = formula.match(/\{\{@([^}]+)\}\}/g) || [];
      if (colRefs.length === 0) continue;

      // First reference is typically the action column
      const firstRef = colRefs[0].replace(/\{\{@/, '').replace(/\}\}/, '');
      const actionCol = columns.find(c => c.name === firstRef && c.type === 'action');

      if (actionCol && !actionColumns.find(a => a.index === actionCol.index)) {
        actionColumns.push(actionCol);

        // Extract the output path from the formula
        // e.g., "{{@Find Work Email (Hunter)}}?.email" -> "?.email"
        const outputMatch = formula.match(/\{\{@[^}]+\}\}(\??\.[a-zA-Z0-9_.?\[\]]+)?/);
        const outputPath = outputMatch ? (outputMatch[1] || '') : '';
        outputPaths.push(outputPath);

        // Look for associated validate column
        const validateName = firstRef.replace(/Find\s+/, 'Validate ').replace(/\s*\([^)]+\)/, match => {
          const provider = match.replace(/[()]/g, '').trim();
          return ` ${provider}`;
        });

        // Also try simpler pattern: "Validate X" where X is the provider name
        const providerMatch = firstRef.match(/\(([^)]+)\)/);
        if (providerMatch) {
          const provider = providerMatch[1];
          const validateCol = columns.find(c =>
            c.name.toLowerCase().includes('validate') &&
            c.name.toLowerCase().includes(provider.toLowerCase()) &&
            c.type === 'action'
          );
          if (validateCol && !validateColumns.find(v => v.index === validateCol.index)) {
            validateColumns.push(validateCol);
          }
        }
      }
    }

    // Verify this is a true waterfall pattern (actions have conditional chains)
    const hasConditionalChain = actionColumns.slice(1).some(col =>
      col.typeSettings?.conditionalRunFormulaText?.length > 50
    );

    if (!hasConditionalChain && actionColumns.length > 1) {
      // Could still be a waterfall if actions reference each other
      const firstActionName = actionColumns[0]?.name;
      const referencesFirst = actionColumns.slice(1).some(col => {
        const cond = col.typeSettings?.conditionalRunFormulaText || '';
        return cond.includes(`{{@${firstActionName}}}`);
      });

      if (!referencesFirst) {
        return null; // Not a waterfall pattern
      }
    }

    if (actionColumns.length < 2) {
      return null;
    }

    return {
      pickerFormula,
      actionColumns,
      validateColumns,
      outputPaths,
      dataType: pickerFormula.typeSettings.dataTypeSettings?.type || 'text',
      waterfallType: pickerFormula.typeSettings.waterfallType
    };
  }

  /**
   * Build a consolidated waterfall column from a group.
   */
  function buildConsolidatedWaterfall(group) {
    const { pickerFormula, actionColumns, validateColumns, outputPaths, dataType, waterfallType } = group;

    // Extract common inputs from the first action column
    const firstAction = actionColumns[0];
    const requiredInputsBinding = extractRequiredInputs(actionColumns);

    // Build steps from action columns
    const steps = actionColumns.map((action, idx) => {
      const outputPath = outputPaths[idx] || '';
      const outputFormula = `{{output}}${outputPath}`;

      // Find associated validate column
      const validateCol = validateColumns.find(v => {
        const providerMatch = action.name.match(/\(([^)]+)\)/);
        if (providerMatch) {
          return v.name.toLowerCase().includes(providerMatch[1].toLowerCase());
        }
        return false;
      });

      // Convert inputsBinding references from {{@Column}} to {{input_name}}
      const inputsBinding = convertInputsToWaterfallFormat(
        action.typeSettings?.inputsBinding || [],
        requiredInputsBinding
      );

      return {
        name: extractProviderName(action.name),
        actionKey: action.typeSettings?.actionKey,
        actionVersion: action.typeSettings?.actionVersion || 1,
        actionPackageId: action.typeSettings?.actionPackageId,
        inputsBinding,
        outputFormulaText: outputFormula,
        useAsCacheKey: false,
        authAccountId: action.typeSettings?.authAccountId || 'aa_placeholder'
      };
    });

    return {
      index: firstAction.index,
      name: pickerFormula.name,
      type: 'waterfall',
      typeSettings: {
        requiredInputsBinding,
        steps,
        dataTypeSettings: { type: dataType }
      }
    };
  }

  /**
   * Extract common required inputs from all action columns.
   */
  function extractRequiredInputs(actionColumns) {
    const inputsMap = new Map();

    for (const action of actionColumns) {
      const inputs = action.typeSettings?.inputsBinding || [];
      for (const input of inputs) {
        // Only include column references, not static values
        if (input.formulaText?.includes('{{@')) {
          const existing = inputsMap.get(input.name);
          if (!existing) {
            inputsMap.set(input.name, input);
          }
        }
      }
    }

    return Array.from(inputsMap.values());
  }

  /**
   * Convert action inputsBinding from {{@Column}} format to {{input_name}} format.
   */
  function convertInputsToWaterfallFormat(actionInputs, requiredInputs) {
    return actionInputs.map(input => {
      let formulaText = input.formulaText;

      // Check if this references a column that's in requiredInputs
      const colMatch = formulaText?.match(/\{\{@([^}]+)\}\}/);
      if (colMatch) {
        const colName = colMatch[1];
        // Find the required input that references this column
        const reqInput = requiredInputs.find(r =>
          r.formulaText?.includes(`{{@${colName}}}`)
        );
        if (reqInput) {
          // Replace {{@Column}} with {{input_name}}
          formulaText = formulaText.replace(
            `{{@${colName}}}`,
            `{{${reqInput.name}}}`
          );
        }
      }

      return {
        name: input.name,
        formulaText
      };
    });
  }

  /**
   * Extract provider name from action column name.
   * e.g., "Find Work Email (Hunter)" -> "Hunter"
   */
  function extractProviderName(actionName) {
    const match = actionName.match(/\(([^)]+)\)/);
    if (match) {
      return match[1];
    }
    // Fall back to cleaning up the name
    return actionName
      .replace(/^Find\s+/, '')
      .replace(/^Enrich\s+/, '')
      .replace(/^Get\s+/, '');
  }

  // ===========================================
  // SCHEMA OPERATIONS
  // ===========================================

  async function fetchFullTableData(tableId) {
    return clayApi(`/tables/${tableId}`);
  }

  async function fetchFullFieldConfigs(tableId, viewId) {
    const tableData = await fetchFullTableData(tableId);
    const tableFields = tableData.fields || tableData.table?.fields || [];

    if (!tableFields || tableFields.length === 0) {
      throw new Error('No fields found in table response');
    }

    const fields = [];
    const fieldOrder = [];

    const gridViews = tableData.gridViews || tableData.table?.gridViews || [];
    const view = gridViews.find(v => v.id === viewId);
    const viewFieldOrder = view?.fieldOrder || [];

    const orderedFieldIds = viewFieldOrder.length > 0
      ? viewFieldOrder
      : tableFields.map(f => f.id);

    for (const fieldId of orderedFieldIds) {
      if (fieldId === 'f_created_at' || fieldId === 'f_updated_at') continue;

      const fieldData = tableFields.find(f => f.id === fieldId);
      if (!fieldData) continue;

      fieldOrder.push(fieldId);
      fields.push({
        id: fieldId,
        name: fieldData.name,
        type: fieldData.type,
        typeSettings: fieldData.typeSettings || null
      });
    }

    console.log(`[ClayMate DD] Fetched ${fields.length} fields`);

    // Fetch source details for source columns
    const sourceColumns = fields.filter(f => f.type === 'source');
    if (sourceColumns.length > 0) {
      for (const field of sourceColumns) {
        const sourceIds = field.typeSettings?.sourceIds || [];
        if (sourceIds.length > 0) {
          try {
            const sourceDetails = await Promise.all(
              sourceIds.map(sid => fetchSourceDetails(sid))
            );
            field.sourceDetails = sourceDetails;
          } catch (error) {
            console.warn(`[ClayMate DD] Failed to fetch source details for "${field.name}"`);
          }
        }
      }
    }

    return { fields, fieldOrder };
  }

  /**
   * Convert schema to portable format
   */
  function schemaToPortable(fields, fieldOrder, options = {}) {
    const { consolidate = true } = options;

    const fieldIdToIndex = {};
    fieldOrder.forEach((id, index) => {
      fieldIdToIndex[id] = index;
    });

    const fieldIdToName = {};
    fields.forEach(f => {
      fieldIdToName[f.id] = f.name;
    });

    const sourceDataRefToName = {};
    fields.forEach(f => {
      if (f.type === 'source' && f.sourceDetails) {
        f.sourceDetails.forEach(source => {
          if (source.dataFieldId) {
            sourceDataRefToName[source.dataFieldId] = f.name;
          }
        });
      }
    });

    let portableFields = fields.map((field, index) => {
      const portable = {
        index,
        name: field.name,
        type: field.type
      };

      if (field.typeSettings) {
        portable.typeSettings = transformFieldReferences(
          JSON.parse(JSON.stringify(field.typeSettings)),
          fieldIdToName,
          sourceDataRefToName
        );
      }

      if (field.type === 'source' && field.sourceDetails) {
        portable.sourceDetails = field.sourceDetails.map(source => ({
          name: source.name,
          type: source.type,
          dataFieldId: source.dataFieldId,
          typeSettings: transformFieldReferences(
            JSON.parse(JSON.stringify(source.typeSettings)),
            fieldIdToName,
            sourceDataRefToName
          )
        }));
      }

      return portable;
    });

    // Consolidate chained actions into native waterfalls
    if (consolidate) {
      portableFields = consolidateWaterfalls(portableFields);
    }

    return {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      columnCount: portableFields.length,
      columns: portableFields
    };
  }

  /**
   * Transform field ID references to column names
   */
  function transformFieldReferences(obj, fieldIdToName, sourceDataRefToName = {}) {
    if (typeof obj === 'string') {
      return obj.replace(/\{\{(f_[a-zA-Z0-9_]+)\}\}/g, (match, fieldId) => {
        const fieldName = fieldIdToName[fieldId];
        if (fieldName) {
          return `{{@${fieldName}}}`;
        }
        const sourceName = sourceDataRefToName[fieldId];
        if (sourceName) {
          return `{{@source:${sourceName}}}`;
        }
        return match;
      });
    }

    if (Array.isArray(obj)) {
      return obj.map(item => transformFieldReferences(item, fieldIdToName, sourceDataRefToName));
    }

    if (obj && typeof obj === 'object') {
      const result = {};
      for (const [key, value] of Object.entries(obj)) {
        result[key] = transformFieldReferences(value, fieldIdToName, sourceDataRefToName);
      }
      return result;
    }

    return obj;
  }

  /**
   * Transform column name references back to field IDs
   */
  function transformColumnNameReferences(obj, nameToFieldId, sourceNameToDataRef = {}) {
    if (typeof obj === 'string') {
      let result = obj;

      result = result.replace(/\{\{@source:([^}]+)\}\}/g, (match, sourceName) => {
        const dataRef = sourceNameToDataRef[sourceName];
        if (dataRef) {
          return `{{${dataRef}}}`;
        }
        return match;
      });

      result = result.replace(/\{\{@([^}]+)\}\}/g, (match, colName) => {
        const fieldId = nameToFieldId[colName];
        if (fieldId) {
          return `{{${fieldId}}}`;
        }
        return match;
      });

      return result;
    }

    if (Array.isArray(obj)) {
      return obj.map(item => transformColumnNameReferences(item, nameToFieldId, sourceNameToDataRef));
    }

    if (obj && typeof obj === 'object') {
      const result = {};
      for (const [key, value] of Object.entries(obj)) {
        result[key] = transformColumnNameReferences(value, nameToFieldId, sourceNameToDataRef);
      }
      return result;
    }

    return obj;
  }

  // ===========================================
  // CREATE TABLE COLUMNS
  // ===========================================

  function buildSourceNameToDataRefMap(fields = []) {
    const sourceNameToDataRef = {};
    fields.forEach(field => {
      if (field.type === 'source' && field.sourceDetails) {
        field.sourceDetails.forEach(source => {
          if (source.dataFieldId) {
            sourceNameToDataRef[field.name] = source.dataFieldId;
          }
        });
      }
    });
    return sourceNameToDataRef;
  }

  async function createField(tableId, viewId, fieldConfig) {
    const payload = {
      ...fieldConfig,
      activeViewId: viewId,
      attributionData: { created_from: 'claymate_dd_extension' }
    };

    if (fieldConfig.type === 'text') {
      payload.typeSettings = {
        dataTypeSettings: { type: 'text' },
        ...(payload.typeSettings || {})
      };
    }

    if (fieldConfig.type === 'formula') {
      if (payload.typeSettings) {
        payload.typeSettings = {
          ...payload.typeSettings,
          dataTypeSettings: payload.typeSettings.dataTypeSettings || { type: 'text' },
          formulaType: payload.typeSettings.formulaType || 'text'
        };
      } else {
        payload.typeSettings = {
          dataTypeSettings: { type: 'text' },
          formulaType: 'text',
          formulaText: '""'
        };
      }
    }

    if (fieldConfig.type === 'action' && payload.typeSettings) {
      payload.typeSettings = {
        ...payload.typeSettings,
        useStaticIP: payload.typeSettings.useStaticIP ?? false,
        dataTypeSettings: payload.typeSettings.dataTypeSettings || { type: 'json' }
      };
    }

    return clayApi(`/tables/${tableId}/fields`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async function updateField(tableId, fieldId, updateConfig) {
    const payload = {
      type: updateConfig.type,
      typeSettings: updateConfig.typeSettings
    };

    if (typeof updateConfig.name === 'string') {
      payload.name = updateConfig.name;
    }

    if (updateConfig.description !== undefined) {
      payload.description = updateConfig.description;
    }

    return clayApi(`/tables/${tableId}/fields/${fieldId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    });
  }

  function mapColumnType(portableType) {
    const typeMap = {
      'basic': 'text',
      'text': 'text',
      'action': 'action',
      'formula': 'formula',
      'source': 'source',
      'select': 'text',
      'waterfall': 'waterfall'
    };
    return typeMap[portableType] || 'text';
  }

  function extractDependencies(typeSettings) {
    if (!typeSettings) return [];

    const deps = new Set();
    const jsonStr = JSON.stringify(typeSettings);

    const sourceMatches = jsonStr.matchAll(/\{\{@source:([^}]+)\}\}/g);
    for (const match of sourceMatches) {
      deps.add(match[1]);
    }

    const fieldMatches = jsonStr.matchAll(/\{\{@([^}]+)\}\}/g);
    for (const match of fieldMatches) {
      if (!match[1].startsWith('source:')) {
        deps.add(match[1]);
      }
    }

    return Array.from(deps);
  }

  function sortByDependencies(columns) {
    const depMap = {};
    const columnByName = {};

    for (const col of columns) {
      columnByName[col.name] = col;
      depMap[col.name] = extractDependencies(col.typeSettings);
    }

    const result = [];
    const visited = new Set();
    const visiting = new Set();

    function visit(name) {
      if (visited.has(name)) return;
      if (visiting.has(name)) return;

      visiting.add(name);

      for (const dep of depMap[name] || []) {
        if (columnByName[dep]) {
          visit(dep);
        }
      }

      visiting.delete(name);
      visited.add(name);

      if (columnByName[name]) {
        result.push(columnByName[name]);
      }
    }

    for (const col of columns) {
      if (col.type === 'source') {
        visit(col.name);
      }
    }

    for (const col of columns) {
      if (col.type !== 'source') {
        visit(col.name);
      }
    }

    return result;
  }

  function needsReferenceResolution(col) {
    if (!col.typeSettings) return false;
    const jsonStr = JSON.stringify(col.typeSettings);
    return jsonStr.includes('{{@');
  }

  async function createFieldsFromSchema(tableId, viewId, portableSchema) {
    const { fields: existingFields } = await fetchFullFieldConfigs(tableId, viewId);

    const results = [];

    const columns = Array.isArray(portableSchema.columns) ? portableSchema.columns : [];
    const updates = Array.isArray(portableSchema.updates) ? portableSchema.updates : [];

    const nameToId = {};
    existingFields.forEach(f => {
      nameToId[f.name] = f.id;
    });

    const sourceNameToDataRef = buildSourceNameToDataRefMap(existingFields);

    const sortedColumns = sortByDependencies(columns);

    console.log(`[ClayMate DD] Creating ${sortedColumns.length} columns...`);

    const context = getTableContext();
    const workspaceId = context.workspaceId;

    for (const col of sortedColumns) {
      const colType = mapColumnType(col.type);
      const hasDependencies = needsReferenceResolution(col);

      try {
        if (colType === 'source' && col.sourceDetails && col.sourceDetails.length > 0) {
          const createdSourceIds = [];

          for (const sourceDetail of col.sourceDetails) {
            try {
              const transformedTypeSettings = transformColumnNameReferences(
                JSON.parse(JSON.stringify(sourceDetail.typeSettings)),
                nameToId,
                sourceNameToDataRef
              );

              const sourceResult = await createSource(workspaceId, tableId, {
                name: sourceDetail.name,
                type: sourceDetail.type,
                typeSettings: transformedTypeSettings
              });

              const sourceId = sourceResult.id || sourceResult.source?.id;
              let dataFieldId = sourceResult.dataFieldId || sourceResult.source?.dataFieldId;

              if (sourceId) {
                createdSourceIds.push(sourceId);

                if (!dataFieldId) {
                  try {
                    const sourceDetails = await fetchSourceDetails(sourceId);
                    dataFieldId = sourceDetails.dataFieldId;
                  } catch (e) {
                    // ignore
                  }
                }

                if (dataFieldId) {
                  sourceNameToDataRef[col.name] = dataFieldId;
                }
              }
            } catch (sourceError) {
              console.error(`[ClayMate DD] Failed to create source "${sourceDetail.name}":`, sourceError.message);
            }

            await new Promise(r => setTimeout(r, 150));
          }

          if (createdSourceIds.length > 0) {
            const fieldConfig = {
              name: col.name,
              type: 'source',
              typeSettings: {
                sourceIds: createdSourceIds,
                canCreateRecords: col.typeSettings?.canCreateRecords ?? true
              }
            };

            const result = await createField(tableId, viewId, fieldConfig);
            results.push({ success: true, operation: 'create', name: col.name, result, type: 'source' });

            const fieldId = result.field?.id || result.id;
            if (fieldId) {
              nameToId[col.name] = fieldId;
            }
          } else {
            throw new Error('No sources were created successfully');
          }
        } else if (colType === 'waterfall' && col.typeSettings) {
          // Transform requiredInputsBinding references back to field IDs
          const transformedSettings = transformColumnNameReferences(
            JSON.parse(JSON.stringify(col.typeSettings)),
            nameToId,
            sourceNameToDataRef
          );

          // Steps' inputsBinding uses {{input_name}} format referencing requiredInputsBinding
          // Clay resolves these at runtime - do NOT transform to field IDs
          const result = await createWaterfall(tableId, {
            name: col.name,
            requiredInputsBinding: transformedSettings.requiredInputsBinding,
            steps: transformedSettings.steps || [],
            dataTypeSettings: transformedSettings.dataTypeSettings,
            conditionalRunFormulaText: transformedSettings.conditionalRunFormulaText,
            // Optional native waterfall validation settings
            safeToSend: transformedSettings.safeToSend,
            requireValidationSuccess: transformedSettings.requireValidationSuccess,
            validationActionConfig: transformedSettings.validationActionConfig,
            includeCatchAll: transformedSettings.includeCatchAll,
            excludeDisposable: transformedSettings.excludeDisposable,
            excludeRoleBased: transformedSettings.excludeRoleBased,
            maxConsecutiveIdenticalNotFound: transformedSettings.maxConsecutiveIdenticalNotFound,
            truncateOutput: transformedSettings.truncateOutput,
            attributeEnum: transformedSettings.attributeEnum,
            hideFromViews: transformedSettings.hideFromViews,
            createDataProviderField: transformedSettings.createDataProviderField,
            mobilePhoneOnly: transformedSettings.mobilePhoneOnly
          });

          results.push({ success: true, operation: 'create', name: col.name, result, type: 'waterfall' });

          const fieldId = result.field?.id || result.id;
          if (fieldId) {
            nameToId[col.name] = fieldId;

            // Waterfall POST creates providers but doesn't set input mappings.
            // PATCH the field to apply requiredInputsBinding + conditionalRun + dataType.
            const patchSettings = {};
            if (transformedSettings.requiredInputsBinding) {
              patchSettings.requiredInputsBinding = transformedSettings.requiredInputsBinding;
            }
            if (transformedSettings.conditionalRunFormulaText) {
              patchSettings.conditionalRunFormulaText = transformedSettings.conditionalRunFormulaText;
            }
            if (transformedSettings.dataTypeSettings) {
              patchSettings.dataTypeSettings = transformedSettings.dataTypeSettings;
            }
            if (transformedSettings.safeToSend !== undefined) {
              patchSettings.safeToSend = transformedSettings.safeToSend;
            }
            if (transformedSettings.requireValidationSuccess !== undefined) {
              patchSettings.requireValidationSuccess = transformedSettings.requireValidationSuccess;
            }
            if (transformedSettings.validationActionConfig) {
              patchSettings.validationActionConfig = transformedSettings.validationActionConfig;
            }
            if (transformedSettings.includeCatchAll !== undefined) {
              patchSettings.includeCatchAll = transformedSettings.includeCatchAll;
            }
            if (transformedSettings.excludeDisposable !== undefined) {
              patchSettings.excludeDisposable = transformedSettings.excludeDisposable;
            }
            if (transformedSettings.excludeRoleBased !== undefined) {
              patchSettings.excludeRoleBased = transformedSettings.excludeRoleBased;
            }
            if (transformedSettings.maxConsecutiveIdenticalNotFound !== undefined) {
              patchSettings.maxConsecutiveIdenticalNotFound = transformedSettings.maxConsecutiveIdenticalNotFound;
            }
            if (transformedSettings.truncateOutput !== undefined) {
              patchSettings.truncateOutput = transformedSettings.truncateOutput;
            }
            if (transformedSettings.attributeEnum) {
              patchSettings.attributeEnum = transformedSettings.attributeEnum;
            }
            if (transformedSettings.hideFromViews !== undefined) {
              patchSettings.hideFromViews = transformedSettings.hideFromViews;
            }
            if (transformedSettings.createDataProviderField !== undefined) {
              patchSettings.createDataProviderField = transformedSettings.createDataProviderField;
            }
            if (transformedSettings.mobilePhoneOnly !== undefined) {
              patchSettings.mobilePhoneOnly = transformedSettings.mobilePhoneOnly;
            }

            if (Object.keys(patchSettings).length > 0) {
              console.log(`[ClayMate DD] PATCHing waterfall "${col.name}" with input mappings + run condition`);
              await updateField(tableId, fieldId, {
                type: 'waterfall',
                typeSettings: patchSettings
              });
            }
          }
        } else {
          const isSelect = col.type === 'select';
          const fieldConfig = {
            name: col.name,
            type: colType
          };

          // Select columns: omit typeSettings from creation (Clay rejects select options on POST)
          if (col.typeSettings && !isSelect) {
            if (hasDependencies) {
              fieldConfig.typeSettings = transformColumnNameReferences(
                JSON.parse(JSON.stringify(col.typeSettings)),
                nameToId,
                sourceNameToDataRef
              );
            } else {
              fieldConfig.typeSettings = col.typeSettings;
            }
          }

          const result = await createField(tableId, viewId, fieldConfig);
          results.push({ success: true, operation: 'create', name: col.name, result });

          const fieldId = result.field?.id || result.id;
          if (fieldId) {
            nameToId[col.name] = fieldId;

            // Select columns: update with select typeSettings after creation
            if (isSelect && col.typeSettings) {
              await updateField(tableId, fieldId, {
                type: 'text',
                typeSettings: col.typeSettings
              });
            }
          }
        }
      } catch (error) {
        console.error(`[ClayMate DD] Failed to create "${col.name}":`, error.message);
        results.push({ success: false, operation: 'create', name: col.name, error: error.message });
      }

      await new Promise(r => setTimeout(r, 150));
    }

    if (updates.length > 0) {
      console.log(`[ClayMate DD] Updating ${updates.length} columns...`);
    }

    for (const update of updates) {
      let fieldId = getUpdateFieldId(update);
      const label = update.name || update.target?.name || fieldId;

      // Resolve name → fieldId if fieldId not provided
      if (!fieldId && update.target?.name) {
        fieldId = nameToId[update.target.name];
        if (!fieldId) {
          console.error(`[ClayMate DD] Cannot resolve "${update.target.name}" — column not found in table`);
          results.push({ success: false, operation: 'update', name: label, error: `Column "${update.target.name}" not found in table` });
          continue;
        }
      }

      try {
        const transformedTypeSettings = transformColumnNameReferences(
          JSON.parse(JSON.stringify(update.typeSettings)),
          nameToId,
          sourceNameToDataRef
        );

        const updateConfig = {
          type: update.type,
          typeSettings: transformedTypeSettings
        };

        if (typeof update.name === 'string') {
          updateConfig.name = update.name;
        }

        if (update.description !== undefined) {
          updateConfig.description = update.description;
        }

        const result = await updateField(tableId, fieldId, updateConfig);
        results.push({
          success: true,
          operation: 'update',
          name: label,
          fieldId,
          type: update.type,
          result
        });

        const updatedName = result?.name || update.name;
        if (updatedName) {
          nameToId[updatedName] = fieldId;
        }
      } catch (error) {
        console.error(`[ClayMate DD] Failed to update "${label}" (${fieldId}):`, error.message);
        results.push({
          success: false,
          operation: 'update',
          name: label,
          fieldId,
          error: error.message
        });
      }

      await new Promise(r => setTimeout(r, 150));
    }

    return results;
  }

  // ===========================================
  // UI COMPONENTS
  // ===========================================

  function injectUI() {
    if (document.getElementById('claymate-dd-container')) return;

    const container = document.createElement('div');
    container.id = 'claymate-dd-container';

    const iconUrl = chrome.runtime.getURL('icon.png');

    container.innerHTML = `
      <button id="claymate-dd-toggle" title="ClayMate DD">
        <img src="${iconUrl}" alt="ClayMate DD" />
      </button>

      <div id="claymate-dd-panel">
        <div class="ctc-header">
          <h3>ClayMate DD</h3>
          <button class="ctc-close" id="ctc-close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
            </svg>
          </button>
        </div>

        <div class="ctc-body">
          <!-- Selected Columns Section -->
          <div class="ctc-section ctc-selection-section" id="ctc-selection-section" style="display: none;">
            <div class="ctc-section-title">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="vertical-align: middle; margin-right: 4px;">
                <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
              </svg>
              <span id="ctc-selection-count">0 Columns Selected</span>
            </div>
            <div class="ctc-selected-list" id="ctc-selected-list"></div>
            <div class="ctc-btn-row">
              <button class="ctc-btn ctc-btn-selection" id="ctc-copy-selected-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/>
                </svg>
                Copy Selected
              </button>
            </div>
            <div id="ctc-selection-status" class="ctc-status"></div>
          </div>

          <div class="ctc-section">
            <div class="ctc-section-title">Export Schema</div>
            <div class="ctc-btn-row">
              <button class="ctc-btn ctc-btn-primary" id="ctc-copy-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/>
                </svg>
                Copy All
              </button>
              <button class="ctc-btn ctc-btn-primary" id="ctc-export-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
                </svg>
                Export JSON
              </button>
            </div>
            <div id="ctc-copy-status" class="ctc-status"></div>
          </div>

          <div class="ctc-section">
            <div class="ctc-section-title">Import Schema</div>
            <div class="ctc-btn-row">
              <button class="ctc-btn ctc-btn-secondary" id="ctc-import-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/>
                </svg>
                Import JSON
              </button>
            </div>
            <input type="file" id="ctc-file-input" accept=".json" style="display: none;" />
            <textarea
              class="ctc-textarea"
              id="ctc-paste-input"
              placeholder="Or paste schema JSON here..."
            ></textarea>
            <button class="ctc-btn ctc-btn-secondary" id="ctc-paste-btn">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M19 2h-4.18C14.4.84 13.3 0 12 0c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z"/>
              </svg>
              Create Columns
            </button>
            <div id="ctc-paste-status" class="ctc-status"></div>
            <div class="ctc-info">
              Note: This creates columns from <code>columns[]</code>. If your schema includes <code>updates[]</code>, matching field IDs will be updated.
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(container);

    // Event listeners
    const toggleBtn = document.getElementById('claymate-dd-toggle');
    const panel = document.getElementById('claymate-dd-panel');
    const closeBtn = document.getElementById('ctc-close');
    const copyBtn = document.getElementById('ctc-copy-btn');
    const exportBtn = document.getElementById('ctc-export-btn');
    const importBtn = document.getElementById('ctc-import-btn');
    const fileInput = document.getElementById('ctc-file-input');
    const pasteBtn = document.getElementById('ctc-paste-btn');
    const copySelectedBtn = document.getElementById('ctc-copy-selected-btn');

    toggleBtn.addEventListener('click', () => {
      panel.classList.toggle('open');
    });

    closeBtn.addEventListener('click', () => {
      panel.classList.remove('open');
    });

    copyBtn.addEventListener('click', handleCopy);
    exportBtn.addEventListener('click', handleExport);
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', handleImport);
    pasteBtn.addEventListener('click', handlePaste);
    copySelectedBtn.addEventListener('click', handleCopySelected);

    startSelectionWatcher();
  }

  function startSelectionWatcher() {
    let lastSelection = [];

    function updateSelectionUI() {
      const selected = getSelectedColumns();
      const selectionSection = document.getElementById('ctc-selection-section');
      const selectionCount = document.getElementById('ctc-selection-count');
      const selectedList = document.getElementById('ctc-selected-list');

      if (!selectionSection) return;

      const selectionChanged = JSON.stringify(selected) !== JSON.stringify(lastSelection);
      if (!selectionChanged) return;

      lastSelection = selected;

      if (selected.length > 0) {
        selectionSection.style.display = 'block';
        selectionCount.textContent = `${selected.length} Column${selected.length > 1 ? 's' : ''} Selected`;

        selectedList.innerHTML = selected
          .map(name => `<span class="ctc-selected-tag">${escapeHtml(name)}</span>`)
          .join('');
      } else {
        selectionSection.style.display = 'none';
        selectedList.innerHTML = '';
      }
    }

    setInterval(updateSelectionUI, 250);

    document.addEventListener('click', () => {
      setTimeout(updateSelectionUI, 50);
    });

    updateSelectionUI();
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function showStatus(elementId, message, type) {
    const el = document.getElementById(elementId);
    el.textContent = message;
    el.className = `ctc-status ${type}`;
  }

  function getUpdateFieldId(update) {
    if (typeof update?.fieldId === 'string' && update.fieldId.trim() !== '') {
      return update.fieldId.trim();
    }
    if (typeof update?.target?.fieldId === 'string' && update.target.fieldId.trim() !== '') {
      return update.target.fieldId.trim();
    }
    return '';
  }

  function validatePortableSchema(schema) {
    const errors = [];
    const hasColumnsKey = Object.prototype.hasOwnProperty.call(schema, 'columns');
    const hasUpdatesKey = Object.prototype.hasOwnProperty.call(schema, 'updates');
    const hasColumns = Array.isArray(schema.columns);
    const hasUpdates = Array.isArray(schema.updates);

    if (!hasColumnsKey && !hasUpdatesKey) {
      errors.push('Schema must include columns[] or updates[]');
      return errors;
    }

    if (hasColumnsKey && !hasColumns) {
      errors.push('Invalid schema: columns must be an array');
    }

    if (hasUpdatesKey && !hasUpdates) {
      errors.push('Invalid schema: updates must be an array');
    }

    if (hasColumns && hasUpdates && schema.columns.length === 0 && schema.updates.length === 0) {
      errors.push('Schema must include at least one create or update operation');
    }

    if (hasColumnsKey && hasColumns && !hasUpdatesKey && schema.columns.length === 0) {
      errors.push('Schema must include at least one column');
    }

    if (hasUpdatesKey && hasUpdates && !hasColumnsKey && schema.updates.length === 0) {
      errors.push('Schema must include at least one update');
    }

    if (hasUpdates) {
      schema.updates.forEach((update, index) => {
        if (!update || typeof update !== 'object' || Array.isArray(update)) {
          errors.push(`updates[${index}] must be an object`);
          return;
        }

        if (update.target !== undefined && (!update.target || typeof update.target !== 'object' || Array.isArray(update.target))) {
          errors.push(`updates[${index}].target must be an object`);
        }

        const hasFieldId = !!getUpdateFieldId(update);
        const hasTargetName = typeof update.target?.name === 'string' && update.target.name.trim() !== '';
        if (!hasFieldId && !hasTargetName) {
          errors.push(`updates[${index}] requires fieldId, target.fieldId, or target.name`);
        }

        if (typeof update.type !== 'string' || update.type.trim() === '') {
          errors.push(`updates[${index}].type is required`);
        } else if (!['text', 'action', 'formula', 'source', 'waterfall'].includes(update.type)) {
          errors.push(`updates[${index}].type is invalid`);
        }

        if (!update.typeSettings || typeof update.typeSettings !== 'object' || Array.isArray(update.typeSettings)) {
          errors.push(`updates[${index}].typeSettings must be an object`);
        }
      });
    }

    return errors;
  }

  async function handleCopy() {
    const copyBtn = document.getElementById('ctc-copy-btn');
    const originalContent = copyBtn.innerHTML;

    try {
      const context = getTableContext();

      if (!context.isTablePage) {
        showStatus('ctc-copy-status', 'Not on a Clay table page', 'error');
        return;
      }

      copyBtn.innerHTML = '<span class="ctc-spinner"></span> Copying...';
      copyBtn.disabled = true;

      const { fields, fieldOrder } = await fetchFullFieldConfigs(context.tableId, context.viewId);

      if (fields.length === 0) {
        showStatus('ctc-copy-status', 'No columns found to copy', 'error');
        return;
      }

      const portable = schemaToPortable(fields, fieldOrder);
      const json = JSON.stringify(portable, null, 2);
      await navigator.clipboard.writeText(json);

      showStatus('ctc-copy-status', `Copied ${fields.length} columns to clipboard`, 'success');

    } catch (error) {
      console.error('Copy failed:', error);
      showStatus('ctc-copy-status', `Error: ${error.message}`, 'error');
    } finally {
      copyBtn.innerHTML = originalContent;
      copyBtn.disabled = false;
    }
  }

  async function handleCopySelected() {
    const copyBtn = document.getElementById('ctc-copy-selected-btn');
    const originalContent = copyBtn.innerHTML;

    try {
      const context = getTableContext();

      if (!context.isTablePage) {
        showStatus('ctc-selection-status', 'Not on a Clay table page', 'error');
        return;
      }

      const selectedColumnNames = getSelectedColumns();

      if (selectedColumnNames.length === 0) {
        showStatus('ctc-selection-status', 'No columns selected', 'error');
        return;
      }

      copyBtn.innerHTML = '<span class="ctc-spinner"></span> Copying...';
      copyBtn.disabled = true;

      const { fields, fieldOrder } = await fetchFullFieldConfigs(context.tableId, context.viewId);

      const selectedFields = fields.filter(f => selectedColumnNames.includes(f.name));
      const selectedFieldOrder = fieldOrder.filter(id => {
        const field = fields.find(f => f.id === id);
        return field && selectedColumnNames.includes(field.name);
      });

      if (selectedFields.length === 0) {
        showStatus('ctc-selection-status', 'Could not find selected columns', 'error');
        return;
      }

      const portable = schemaToPortable(selectedFields, selectedFieldOrder);
      const json = JSON.stringify(portable, null, 2);
      await navigator.clipboard.writeText(json);

      showStatus('ctc-selection-status', `Copied ${selectedFields.length} column${selectedFields.length > 1 ? 's' : ''}`, 'success');

    } catch (error) {
      console.error('Copy selected failed:', error);
      showStatus('ctc-selection-status', `Error: ${error.message}`, 'error');
    } finally {
      copyBtn.innerHTML = originalContent;
      copyBtn.disabled = false;
    }
  }

  async function handleExport() {
    const exportBtn = document.getElementById('ctc-export-btn');
    const originalContent = exportBtn.innerHTML;

    try {
      const context = getTableContext();

      if (!context.isTablePage) {
        showStatus('ctc-copy-status', 'Not on a Clay table page', 'error');
        return;
      }

      exportBtn.innerHTML = '<span class="ctc-spinner"></span> Exporting...';
      exportBtn.disabled = true;

      const { fields, fieldOrder } = await fetchFullFieldConfigs(context.tableId, context.viewId);

      if (fields.length === 0) {
        showStatus('ctc-copy-status', 'No columns found to export', 'error');
        return;
      }

      const portable = schemaToPortable(fields, fieldOrder);
      const json = JSON.stringify(portable, null, 2);

      const date = new Date().toISOString().split('T')[0];
      const filename = `clay-schema-${context.tableId}-${date}.json`;

      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showStatus('ctc-copy-status', `Exported ${fields.length} columns to ${filename}`, 'success');

    } catch (error) {
      console.error('Export failed:', error);
      showStatus('ctc-copy-status', `Error: ${error.message}`, 'error');
    } finally {
      exportBtn.innerHTML = originalContent;
      exportBtn.disabled = false;
    }
  }

  async function handleImport(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const pasteInput = document.getElementById('ctc-paste-input');

      try {
        JSON.parse(text);
      } catch (e) {
        showStatus('ctc-paste-status', 'Invalid JSON file', 'error');
        return;
      }

      pasteInput.value = text;
      showStatus('ctc-paste-status', `Loaded ${file.name} - click "Create Columns" to import`, 'info');

    } catch (error) {
      console.error('Import failed:', error);
      showStatus('ctc-paste-status', `Error reading file: ${error.message}`, 'error');
    } finally {
      event.target.value = '';
    }
  }

  async function handlePaste() {
    const pasteBtn = document.getElementById('ctc-paste-btn');
    const pasteInput = document.getElementById('ctc-paste-input');
    const originalContent = pasteBtn.innerHTML;

    try {
      const context = getTableContext();

      if (!context.isTablePage) {
        showStatus('ctc-paste-status', 'Not on a Clay table page', 'error');
        return;
      }

      const inputText = pasteInput.value.trim();
      if (!inputText) {
        showStatus('ctc-paste-status', 'Please paste a schema JSON first', 'error');
        return;
      }

      let schema;
      try {
        schema = JSON.parse(inputText);
      } catch (e) {
        showStatus('ctc-paste-status', 'Invalid JSON format', 'error');
        return;
      }

      const validationErrors = validatePortableSchema(schema);
      if (validationErrors.length > 0) {
        showStatus('ctc-paste-status', validationErrors[0], 'error');
        return;
      }

      pasteBtn.innerHTML = '<span class="ctc-spinner"></span> Applying...';
      pasteBtn.disabled = true;

      const results = await createFieldsFromSchema(context.tableId, context.viewId, schema);

      const created = results.filter(r => r.success && r.operation === 'create').length;
      const updated = results.filter(r => r.success && r.operation === 'update').length;
      const failed = results.filter(r => !r.success).length;

      const summaryParts = [];
      if (created > 0) summaryParts.push(`created ${created}`);
      if (updated > 0) summaryParts.push(`updated ${updated}`);
      if (summaryParts.length === 0) summaryParts.push('No changes');
      const summary = summaryParts.join(', ');

      if (failed === 0) {
        showStatus('ctc-paste-status', `${summary}. Refresh to see changes.`, 'success');
      } else {
        showStatus('ctc-paste-status', `${summary}, failed ${failed}. Check console.`, 'info');
      }

    } catch (error) {
      console.error('Paste failed:', error);
      showStatus('ctc-paste-status', `Error: ${error.message}`, 'error');
    } finally {
      pasteBtn.innerHTML = originalContent;
      pasteBtn.disabled = false;
    }
  }

  // ===========================================
  // INITIALIZATION
  // ===========================================

  function init() {
    if (!window.location.href.includes('app.clay.com')) return;

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', injectUI);
    } else {
      setTimeout(injectUI, 1000);
    }

    console.log('[ClayMate DD] Extension loaded');
  }

  init();

})();
