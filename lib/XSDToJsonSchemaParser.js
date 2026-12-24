

const { Xsd2JsonSchema, BaseConversionVisitor, XsdFile } = require('../assets/xsd2jsonschemafaker'),
  { Log } = require('./WSDLObject'),
  SCHEMA_FILE_PATTERN = /^schema_(\d+)\.xsd$/,
  LOADED_STATES = new WeakMap();

/**
 * Returns the top-level component (a child of <schema>) that contains a node
 * @param {Node} node a node of the schema document
 * @param {Node} schemaElement the <schema> element
 * @returns {Node} the component, undefined when the node is the <schema> element or outside it
 */
function getTopLevelComponent(node, schemaElement) {
  let component = node;
  while (component && component.parentNode && component.parentNode !== schemaElement) {
    component = component.parentNode;
  }
  return component && component.parentNode === schemaElement ? component : undefined;
}

/**
 * Returns the name of a schema component as '<localName> <name>', e.g. 'complexType ArrayOfString'
 * @param {Node} component the component
 * @returns {string} the name
 */
function getComponentName(component) {
  return `${component.localName} ${component.getAttribute('name') || ''}`.trim();
}

/**
 * Records where the conversion threw first, so that only that schema component has to be left out
 */
class IsolatingConversionVisitor extends BaseConversionVisitor {

  /**
   * Converts one node and records the failing schema and top-level component when the conversion throws
   * @param {Node} node the node to convert
   * @param {object} jsonSchema the JSON schema of the file being converted
   * @param {object} xsd the XSD file being converted
   * @returns {boolean} the converter result
   */
  visit(node, jsonSchema, xsd) {
    try {
      return super.visit(node, jsonSchema, xsd);
    }
    catch (error) {
      if (!this.failure) {
        const match = SCHEMA_FILE_PATTERN.exec(String(xsd.filename));
        this.failure = {
          schemaIndex: match ? Number(match[1]) : undefined,
          component: match ? getTopLevelComponent(node, xsd.schemaElement) : undefined
        };
      }
      throw error;
    }
  }
}

/**
 * Accepts an XSD file loaded by a previous attempt in place of its text, so a retry does not parse it again.
 * Conversion writes nested xmlns declarations and imports onto the file, so a reused file is first reset to its
 * state right after parsing; only the removal of a failing component carries over.
 */
class ReloadingXsd2JsonSchema extends Xsd2JsonSchema {

  /**
   * Loads one schema, from its text or from an already loaded XSD file
   * @param {string} uri the schema file name
   * @param {string|XsdFile} schema the schema text or loaded file
   * @returns {undefined} nothing
   */
  loadSchema(uri, schema) {
    if (schema instanceof XsdFile) {
      const loadedState = LOADED_STATES.get(schema);
      schema.namespaces = { ...loadedState.namespaces };
      schema.imports = { ...loadedState.imports };
      this.namespaceManager.xmlSchemas[uri] = schema;
      return;
    }
    super.loadSchema(uri, schema);
    const xsd = this.namespaceManager.xmlSchemas[uri];
    LOADED_STATES.set(xsd, { namespaces: { ...xsd.namespaces }, imports: { ...xsd.imports } });
  }
}


/**
 * Class to parse and input XSD (string xml) into a
 * jsonSchema
 */
class XSDToJsonSchemaParser {

  /**
   * Takes the schema xml (XSD) and convert it to a
   * jsonSchema
   * @param {string} schema xml schema (XSD)
   * @returns {object} JsonSchema representing the XSD
   */
  parseSchema(schema) {
    let convertedSchemas,
      jsonSchema;
    const xs2js = new Xsd2JsonSchema();
    try {
      convertedSchemas = xs2js.processAllSchemas({
        schemas: {
          'schema.xsd': schema
        }
      });
      jsonSchema = convertedSchemas['schema.xsd'].getJsonSchema();
      return jsonSchema;
    }
    catch (error) {
      console.error('There was an error getting json schema from xsd ', error);
    }
    return undefined;
  }


  /**
   * Takes all the xsd schemas to convert to json schema. A component or schema the converter cannot handle is left
   * out and reported in the log, so that it does not take the other components down with it.
   * @param {Array} schemas array of xml string schemas (XSD)
   * @param {Log} log receives an XSD_* warning for every component, schema or reference left out (optional)
   * @returns {Array} JsonSchemas representing the XSDs, an empty one for a schema left out
   */
  parseAllSchemas(schemas, log) {
    // A caller without a log still gets the isolation, only without the report.
    const warningLog = log && typeof log.logWarning === 'function' ? log : new Log(),
      current = schemas.slice(),
      // Every retry removes a component or a whole schema, so markup and schema counts bound the retries.
      maxAttempts = schemas.reduce((sum, schema) => { return sum + (String(schema).match(/</g) || []).length; },
        schemas.length + 1);
    let previousKey,
      lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { jsonSchemas, unresolved, error, failure, loadedSchemas } = this.tryParseAllSchemas(current);
      let schemaIndex,
        key;
      if (jsonSchemas) {
        unresolved.forEach((reference) => {
          warningLog.logWarning('XSD_UNRESOLVED_REFERENCE', reference.message,
            { type: reference.fullTypeName, namespace: reference.namespace });
        });
        return jsonSchemas.map((jsonSchema) => { return jsonSchema || { definitions: {} }; });
      }
      lastError = error;
      // Parsing dominates the cost of a retry, so the next attempt reuses the loaded files.
      current.forEach((schema, index) => {
        current[index] = loadedSchemas[`schema_${index}.xsd`] || schema;
      });
      schemaIndex = failure && failure.schemaIndex !== undefined ? failure.schemaIndex :
        this.findFailingSchemaIndex(current);
      if (schemaIndex < 0) {
        warningLog.logWarning('XSD_CONVERSION_FAILED', error.message);
        return [];
      }
      key = failure && failure.component ? schemaIndex + '|' + getComponentName(failure.component) : undefined;
      // The same component failing again means removing it did not help, so the schema is left out instead.
      if (key && key !== previousKey) {
        previousKey = key;
        warningLog.logWarning('XSD_COMPONENT_SKIPPED', error.message, this.getComponentDetails(failure.component,
          schemaIndex));
        failure.component.parentNode.removeChild(failure.component);
      }
      else {
        warningLog.logWarning('XSD_SCHEMA_SKIPPED', error.message, { schemaIndex });
        current[schemaIndex] = undefined;
      }
    }
    warningLog.logWarning('XSD_CONVERSION_FAILED', lastError.message);
    return [];
  }

  /**
   * Converts the schemas together
   * @param {Array} schemas xml string schemas or loaded XSD files, undefined for a schema left out
   * @returns {object} { jsonSchemas, unresolved } on success, { error, failure, loadedSchemas } otherwise
   */
  tryParseAllSchemas(schemas) {
    const visitor = new IsolatingConversionVisitor(),
      xs2js = new ReloadingXsd2JsonSchema({ visitor }),
      schemasToParse = {};
    schemas.forEach((schema, index) => {
      if (schema !== undefined) {
        schemasToParse[`schema_${index}.xsd`] = schema;
      }
    });
    try {
      const convertedSchemas = xs2js.processAllSchemas({ schemas: schemasToParse });
      return {
        jsonSchemas: schemas.map((schema, index) => {
          return schema === undefined ? undefined : convertedSchemas[`schema_${index}.xsd`].getJsonSchema();
        }),
        unresolved: xs2js.namespaceManager.unresolvedForwardReferences || []
      };
    }
    catch (error) {
      return { error, failure: visitor.failure, loadedSchemas: xs2js.namespaceManager.xmlSchemas };
    }
  }

  /**
   * Returns the index of the first schema that fails to convert on its own, or -1
   * @param {Array} schemas xml string schemas or loaded XSD files, undefined for a schema left out
   * @returns {number} the schema index
   */
  findFailingSchemaIndex(schemas) {
    return schemas.findIndex((schema, index) => {
      return schema !== undefined && this.tryParseAllSchemas(schemas.map((other, otherIndex) => {
        return otherIndex === index ? other : undefined;
      })).error !== undefined;
    });
  }

  /**
   * Returns the warning details that name a component left out
   * @param {Node} component the top-level schema component
   * @param {number} schemaIndex the index of its schema
   * @returns {object} { schemaIndex, targetNamespace, component }
   */
  getComponentDetails(component, schemaIndex) {
    const targetNamespace = component.ownerDocument.documentElement.getAttribute('targetNamespace'),
      details = { schemaIndex };
    // The index is the one after dependency sorting, so the namespace is what identifies the schema.
    if (targetNamespace) {
      details.targetNamespace = targetNamespace;
    }
    details.component = getComponentName(component);
    return details;
  }
}

module.exports = {
  XSDToJsonSchemaParser
};
