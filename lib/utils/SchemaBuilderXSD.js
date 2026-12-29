const { ElementResolver } = require('./ElementResolver'),
  _ = require('lodash');

const XMLBuilder = require('fast-xml-builder').default,
  parserOptions = {
    ignoreAttributes: false,
    cdataPropName: '__cdata',
    format: true,
    indentBy: '  ',
    suppressEmptyNode: false,
    suppressBooleanAttributes: false,
    processEntities: false
  },
  {
    getLastSegmentURL
  } = require('./textUtils'),
  {
    ERROR_ELEMENT_IDENTIFIER
  } = require('../constants/processConstants'),
  {
    getArrayFrom,
    getDeepCopyOfObject,
    getShallowCopyOfObject
  } = require('./objectUtils'),
  {
    getXMLAttributeByName,
    getXMLNodeByName,
    getQNamePrefix,
    getQNameLocal,
    XML_NAMESPACE_SEPARATOR
  } = require('./XMLParsedUtils'),
  Element = require('../WSDLObject').Element,
  {
    orderSchemasAccordingToDependencies
  } = require('../../lib/utils/orderSchemasByDependency'),
  WsdlError = require('../WsdlError'),
  UserError = require('../UserError'),
  {
    isKnownType
  } = require('./knownTypes'),
  {
    COMPLEX_TYPE_TAG,
    GROUP_TAG,
    SIMPLE_TYPE_TAG,
    ATTRIBUTE_ELEMENT,
    ATTRIBUTE_TYPE_TAG
  } = require('../constants/XSDConstants'),

  TYPES_TAG = 'types',
  ATTRIBUTE_TARGET_NAMESPACE = 'targetNamespace',
  SCHEMA_TAG = 'schema',
  MESSAGE_TAG = 'message',
  ATTRIBUTE_NAME = 'name',
  ATTRIBUTE_PART = 'part',
  ATTRIBUTE_TYPE = 'type',
  traverseUtility = require('traverse'),
  IS_KNOWN_TYPE = 'knownType',
  IS_ELEMENT = 'isElement',
  IS_SIMPLE_TYPE = 'isSimpleType',
  IS_COMPLEX_TYPE = 'isComplexType',
  ANONIMOUS = 'anonimous',
  REPLACE_CASES = [{
    tagName: 'all',
    newTagName: 'sequence'
  }],
  DEFINITIONS_FILTER = '#/definitions/',
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_',
  {
    createErrorElement,
    createMissingRootElement,
    getQNameNamespace
  } = require('./WSDLElementUtils'),
  { getChildrenByLocalName, getAttributeByLocalName } = require('./bindingAttachments'),
  {
    sortElementsAccordingToDependencies
  } = require('./sortSchemaItemsUtils'),
  {
    XSDToJsonSchemaParser
  } = require('../XSDToJsonSchemaParser'),
  {
    ParticleIndex,
    OccurrencePlanner,
    getCopies
  } = require('./ParticleIndex'),
  { getChildTagOrder } = require('../XMLParser'),
  oneOfIdentifier = 'oneOf',
  anyOfIdentifier = 'anyOf',
  XML_NAMESPACE = 'xmlns',
  XSD_NAMESPACE_URL = 'http://www.w3.org/2001/XMLSchema',
  SOAP_ENCODING_NAMESPACE = 'http://schemas.xmlsoap.org/soap/encoding/',
  // The SOAP 1.1 encoding schema names its types after the XSD built-ins they stand for, except this one.
  SOAP_ENCODING_BUILT_IN_ALIASES = { base64: 'base64Binary' },
  MAX_OCCURS_ATTRIBUTE = 'maxOccurs',
  QNAME_ATTRIBUTES = ['type', 'base', 'ref', 'itemType', 'substitutionGroup', 'refer'],
  QNAME_LIST_ATTRIBUTES = ['memberTypes'],
  XML_PREFIX = 'xml',
  // A side table, so the elements built for messages carry no WSDL node into envelopes and cache keys.
  MESSAGE_OF_ELEMENT = new WeakMap(),
  // The warnings of a message element's unresolved parts, reported only when an operation uses the message.
  MESSAGE_PART_WARNINGS = new WeakMap(),
  // The placeholders of message parts that do not resolve, which URL and form parameters leave out.
  UNRESOLVED_PARTS = new WeakSet(),
  PLACEHOLDER_IN_XML = ' The generated XML contains a placeholder.',
  PLACEHOLDER_IN_HTTP = ' It is left out of URL and form parameters, and XML contains a placeholder.',
  NOT_DEFINED_PREDICATE = 'is not defined',
  { BuiltInTypeConverter } = require('../../assets/xsd2jsonschemafaker'),
  // The names xsd2jsonschema converts as built-ins; the constructor and the options accessor are not types.
  XSD_BUILT_IN_TYPES = new Set(Object.getOwnPropertyNames(BuiltInTypeConverter.prototype).filter((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(BuiltInTypeConverter.prototype, name);
    return name !== 'constructor' && typeof descriptor.value === 'function';
  })),
  // XML Schema Part 2 sections 3.2 and 3.3, plus the ur-types anyType and anySimpleType (Part 1 section 3.4.7).
  // xsd2jsonschema also converts names that are no XSD 1.0 datatype (schema, anyURI_RFC3986, dateTimeStamp, ...).
  XSD_PART_BUILT_INS = ['anyType', 'anySimpleType', 'string', 'boolean', 'decimal', 'float', 'double', 'duration',
    'dateTime', 'time', 'date', 'gYearMonth', 'gYear', 'gMonthDay', 'gDay', 'gMonth', 'hexBinary', 'base64Binary',
    'anyURI', 'QName', 'NOTATION', 'normalizedString', 'token', 'language', 'NMTOKEN', 'NMTOKENS', 'Name', 'NCName',
    'ID', 'IDREF', 'IDREFS', 'ENTITY', 'ENTITIES', 'integer', 'nonPositiveInteger', 'negativeInteger', 'long', 'int',
    'short', 'byte', 'nonNegativeInteger', 'unsignedLong', 'unsignedInt', 'unsignedShort', 'unsignedByte',
    'positiveInteger'],
  // Old Axis WSDLs bind the XML Schema drafts' namespaces, and SOAP encoding derives its types from the built-ins.
  BUILT_IN_PART_NAMESPACES = [XSD_NAMESPACE_URL, 'http://www.w3.org/2000/10/XMLSchema',
    'http://www.w3.org/1999/XMLSchema', SOAP_ENCODING_NAMESPACE],
  // xsd2jsonschema's patterns for these sample values outside their lexical spaces ('P', '0-00') or an empty or
  // odd-length hexBinary, so their parts sample from valid subsets instead. Values are validated as the built-in.
  BUILT_IN_PART_SCHEMAS = {
    duration: { type: 'string', pattern: 'P[1-9]D' },
    gYear: { type: 'string', pattern: '20[0-9]{2}' },
    gYearMonth: { type: 'string', pattern: '20[0-9]{2}-(0[1-9]|1[0-2])' },
    gMonthDay: { type: 'string', pattern: '--(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])' },
    gDay: { type: 'string', pattern: '---(0[1-9]|1[0-9]|2[0-8])' },
    gMonth: { type: 'string', pattern: '--(0[1-9]|1[0-2])' },
    hexBinary: { type: 'string', contentEncoding: 'base16' }
  },
  SIMPLE_TYPE_FACETS = ['type', 'minimum', 'maximum', 'maxLength', 'minLength', 'pattern', 'contentEncoding', 'enum'],
  builtInTypes = new BuiltInTypeConverter();

/**
 * Returns the json schema xsd2jsonschema converts an XSD built-in to
 * @param {string} builtIn the built-in's local name, e.g. dateTime
 * @returns {object} the json schema
 */
function getBuiltInSchema(builtIn) {
  const schema = {};
  try {
    builtInTypes[builtIn]({}, schema, {});
  }
  catch (error) {
    // Some converters need a schema file to write to; the name alone still gives a known sample type.
    return { type: isKnownType(builtIn) ? builtIn : 'string' };
  }
  return schema;
}

/**
 * Returns the XSD built-in a part's type QName names (WSDL 1.1 section 2.3.1, XML Schema Part 2 section 3)
 * @param {string} local the local name of the QName
 * @param {string} namespace the namespace of the QName, undefined when its prefix is not declared
 * @returns {string} the built-in's local name, undefined for a type of any other namespace
 */
function getBuiltInPartType(local, namespace) {
  const builtIn = namespace === SOAP_ENCODING_NAMESPACE ? SOAP_ENCODING_BUILT_IN_ALIASES[local] || local : local;
  return BUILT_IN_PART_NAMESPACES.includes(namespace) && XSD_PART_BUILT_INS.includes(builtIn) ? builtIn : undefined;
}

/**
 * Returns the tags of a node's children in document order. A copy made without wildcards reads them from the
 * parsed node it was copied from, without the children the copy left out.
 * @param {object} parsedXml the parsed document
 * @param {WeakMap} parsedNodes each copied node and the parsed node it was copied from
 * @param {object} node a parsed or copied node
 * @returns {Array} the tags, undefined when the order is unknown
 */
function getCopyChildTagOrder(parsedXml, parsedNodes, node) {
  const parsed = parsedNodes.get(node),
    order = getChildTagOrder(parsedXml, parsed || node),
    positions = {};
  if (!parsed || !Array.isArray(order)) {
    return order;
  }
  return order.filter((tag) => {
    const position = positions[tag] || 0,
      source = _.castArray(parsed[tag])[position];
    positions[tag] = position + 1;
    return node[tag] !== undefined && _.castArray(node[tag]).some((child) => {
      return (parsedNodes.get(child) || child) === source;
    });
  });
}

/**
 * Reads a wsdl:arrayType value (SOAP 1.1 section 5.4.2): the member type QName, the ranks it adds and the size
 * @param {string} value the value, e.g. 'xsd:string[]', 'xsd:string[,]' or 'xsd:string[][]'
 * @returns {object} { itemType, ranks, dimensions }: ranks the number of dimensions of each rank the member type
 *  adds, dimensions those of the size; undefined when there is no member type
 */
function parseSoapArrayType(value) {
  const match = typeof value === 'string' ? (/^([^[\]\s]+)\s*((?:\[[\d,\s]*\]\s*)*)$/).exec(value) : null,
    groups = match ? match[2].match(/\[[^\]]*\]/g) || [] : [],
    dimensionsOf = (group) => { return group.split(',').length; };
  if (!match) {
    return undefined;
  }
  return {
    itemType: match[1],
    ranks: groups.slice(0, -1).map(dimensionsOf),
    dimensions: groups.length > 0 ? dimensionsOf(groups[groups.length - 1]) : 1
  };
}

/**
 * Tells why the element or type a message part references is missing: it is not declared in wsdl:types, or it is
 * declared and was left out when its schema was converted
 * @param {object} definitions the parsed definitions
 * @param {Log} log the log holding the XSD_* warnings of the schema conversion
 * @param {string} kind element or type, the part attribute holding the reference
 * @param {string} local the local name of the reference
 * @param {string} namespace the namespace of the reference, undefined when its prefix is not declared
 * @returns {string} 'is not defined', else 'is declared in wsdl:types but could not be converted', naming the
 *  XSD_* warning that tells why when there is one
 */
function getMissingComponentPredicate(definitions, log, kind, local, namespace) {
  const tags = kind === ATTRIBUTE_ELEMENT ? [ATTRIBUTE_ELEMENT] : [COMPLEX_TYPE_TAG, SIMPLE_TYPE_TAG],
    schemas = getChildrenByLocalName(definitions, TYPES_TAG).reduce((all, types) => {
      return all.concat(getChildrenByLocalName(types, SCHEMA_TAG));
    }, []),
    declared = schemas.some((schema) => {
      const targetNamespace = getAttributeByLocalName(schema, ATTRIBUTE_TARGET_NAMESPACE);
      return (namespace === undefined || (targetNamespace || '') === namespace) && tags.some((tag) => {
        return getChildrenByLocalName(schema, tag).some((component) => {
          return getAttributeByLocalName(component, ATTRIBUTE_NAME) === local;
        });
      });
    }),
    warnings = log && Array.isArray(log.warnings) ? log.warnings : [],
    cause = warnings.find((warning) => {
      return warning.code === 'XSD_COMPONENT_SKIPPED' && tags.some((tag) => {
        return warning.component === `${tag} ${local}`;
      }) && (namespace === undefined || (warning.targetNamespace || '') === namespace);
    }) || warnings.find((warning) => {
      return warning.code === 'XSD_SCHEMA_SKIPPED' || warning.code === 'XSD_CONVERSION_FAILED';
    });
  if (!declared) {
    return NOT_DEFINED_PREDICATE;
  }
  return 'is declared in wsdl:types but could not be converted' + (cause ? ` (see ${cause.code})` : '');
}

/**
 * Class to map types schemas from xml parsed document
 * into an array of elements nodes
 */
class SchemaBuilderXSD {

  /**
   * Build the WSDLObject elements
   * @param {object} parsedXml the binding operation object
   * @param {string} principalPrefix the principal prefix of document
   * @param {string} wsdlRoot the root depending on version
   * @param {WSDLObject} wsdlObject the wsdlObject parsed object
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {[Element]} the information of the types
   */
  getElements(parsedXml, principalPrefix, wsdlRoot, wsdlObject, parserPlaceholder) {
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    let elementsFromMessages = [],
      xsdParser = new XSDToJsonSchemaParser(),
      allElements = {},
      resolver;
    allElements.elements = [];
    allElements.simpleTypeElements = [];
    allElements.complexTypeElements = [];
    allElements.groupElements = [];
    allElements.globalAttributesElements = [];

    this.parsedNodes = new WeakMap();
    this.referencePrefixes = new Map();
    this.schemaDeclarations = new Map();
    this.declaredTypes = new Set();
    // The schemas are indexed without their wildcards, so a copied node finds its order through the parsed one.
    this.particleIndex = new ParticleIndex(parserPlaceholder, wsdlObject && wsdlObject.allNameSpaces, (node) => {
      return getCopyChildTagOrder(parsedXml, this.parsedNodes, node);
    });
    const types = this.getTypes(parsedXml, principalPrefix, wsdlRoot);
    types.forEach((type) => {
      let schemaTags = [],
        jsonSchemas,
        mergedDefinitionsSchema,
        schemaStrings = [];
      schemaTags = this.getSchemasInformation(type, wsdlObject, parserPlaceholder);

      const sortedSchemas = orderSchemasAccordingToDependencies(schemaTags, parserPlaceholder,
        wsdlObject.allNameSpaces);
      this.knownSchemaNamespaces = new Set(sortedSchemas.map((schema) => { return schema.targetNamespace; }));
      sortedSchemas.forEach((schema) => {
        const prefixFilter = schema.foundLocalSchemaNamespace.prefixFilter;
        [].concat(this.getComplexTypesFromSchema(schema.foundSchemaTag, prefixFilter) || [],
          this.getSimpleTypesFromSchema(schema.foundSchemaTag, prefixFilter) || []).forEach((type) => {
          this.declaredTypes.add((schema.targetNamespace || '') + '|' + getXMLAttributeByName(type, parserPlaceholder,
            ATTRIBUTE_NAME));
        });
      });

      sortedSchemas.forEach((schemaTag) => {

        schemaStrings.push(this.getXMLSchemaProcessed(schemaTag.foundSchemaTag, schemaTag.foundLocalSchemaNamespace,
          schemaTag.targetNamespace, schemaTag.tnsNamespace, parserPlaceholder, wsdlObject.allNameSpaces));
      });
      jsonSchemas = xsdParser.parseAllSchemas(schemaStrings, wsdlObject.log);
      mergedDefinitionsSchema = this.mergeAllSchemaDefinitionsInOne(jsonSchemas);
      // References name their schema by its index here (schema_<index>.json), so a type's fields can take
      // the prefix and form of the schema that declares the type.
      this.schemaAttributesByIndex = sortedSchemas.map((schema) => { return this.getSchemaAttributes(schema, true); });

      sortedSchemas.forEach((schema, index) => {
        this.getWSDLElementsFromJsonSchema({
          jsonSchema: mergedDefinitionsSchema, schemaTagInformation: schema,
          parserPlaceholder,
          elements: allElements.elements,
          simpleTypeElements: allElements.simpleTypeElements,
          complexTypeElements: allElements.complexTypeElements,
          groupElements: allElements.groupElements,
          globalAttributesElements: allElements.globalAttributesElements,
          currentSchemaIndex: index
        });
      });
    });
    resolver = new ElementResolver(allElements);
    resolver.resolveAll();
    // Before the message parts are built, so that the copies made for rpc type= parts carry the plans.
    this.planOccurrences(allElements);
    elementsFromMessages = this.getElementsFromMessages(parsedXml, principalPrefix,
      allElements.elements, allElements.simpleTypeElements, allElements.complexTypeElements,
      parserPlaceholder, wsdlRoot, wsdlObject && wsdlObject.log);
    return allElements.elements.concat(elementsFromMessages);
  }


  /**
   * Takes in an array of JsonSchemas and merge them into one
   * takes the global information from the first one
   * @param {Array} jsonSchemas Json Schemas array
   * @returns {object} the merged jsonSchema
   */
  mergeAllSchemaDefinitionsInOne(jsonSchemas) {
    let mergedDefinitionsSchema;
    if (jsonSchemas && jsonSchemas.length > 0) {
      mergedDefinitionsSchema = getDeepCopyOfObject(jsonSchemas[0]);
      var definitions = {};
      jsonSchemas.forEach((jsonSchema) => {
        const renamed = new Set();
        Object.keys(jsonSchema.definitions).forEach((defName) => {
          if (!definitions[defName]) {
            definitions[defName] = jsonSchema.definitions[defName];
          }
          else {
            renamed.add(defName);
            definitions[jsonSchema.$id + '/' + defName] = jsonSchema.definitions[defName];
          }
        });
        if (renamed.size > 0 && jsonSchema.$id) {
          this.qualifyRenamedReferences(jsonSchema.definitions, jsonSchema.$id, renamed);
        }
      });
      mergedDefinitionsSchema.definitions = definitions;
      // Global attributes of every schema are needed, not only the first one's, for attribute ref= lookups.
      const globalAttributes = {};
      this.globalAttributeSchemaIds = {};
      jsonSchemas.forEach((jsonSchema) => {
        Object.keys(jsonSchema.globalAttributes || {}).forEach((name) => {
          const key = !globalAttributes[name] ? name : jsonSchema.$id && jsonSchema.$id + '/' + name;
          if (key) {
            globalAttributes[key] = jsonSchema.globalAttributes[name];
            this.globalAttributeSchemaIds[key] = jsonSchema.$id;
          }
        });
      });
      if (Object.keys(globalAttributes).length > 0) {
        mergedDefinitionsSchema.globalAttributes = globalAttributes;
      }
    }
    return mergedDefinitionsSchema;
  }

  /**
   * Rewrites a schema's same-file references to its definitions renamed '<schema id>/<name>' as
   * '<schema id>#/definitions/<name>', since by local name they resolve to the earlier schema's definition
   * @param {object} node the json schema node to rewrite in place
   * @param {string} schemaId the $id of the schema
   * @param {Set} renamed the renamed definition names
   * @returns {undefined} nothing
   */
  qualifyRenamedReferences(node, schemaId, renamed) {
    if (!node || typeof node !== 'object') {
      return;
    }
    const match = typeof node.$ref === 'string' && (/^#\/definitions\/(.+)$/).exec(node.$ref);
    if (match && renamed.has(match[1])) {
      node.$ref = schemaId + node.$ref;
    }
    Object.keys(node).forEach((key) => {
      this.qualifyRenamedReferences(node[key], schemaId, renamed);
    });
  }

  /**
   * Returns all the schema tags information
   * tag information namespace definition and target Namespace
   * @param {object} typeElement the element "type" from wsdl
   * @param {WSDLObject} wsdlObject the whole wsdl object
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTE
   * @returns {[Element]} the information of the types
   */
  getSchemasInformation(typeElement, wsdlObject, parserPlaceholder) {
    let schemaTags = [],
      globalSchemaTag,
      schemasToReturn = [],
      schemasWithLocalDefinition,
      uniqueTargetNamespaces,
      targetNamespaces;

    if (wsdlObject.schemaNamespace) {
      globalSchemaTag =
        getArrayFrom(typeElement[wsdlObject.schemaNamespace.prefixFilter + SCHEMA_TAG]);
    }
    if (globalSchemaTag) {
      globalSchemaTag.forEach((schemaTag) => {
        let targetNamespace = getXMLAttributeByName(schemaTag, parserPlaceholder, ATTRIBUTE_TARGET_NAMESPACE),
          tnsNamespace = Array.isArray(wsdlObject.allNameSpaces) && wsdlObject.allNameSpaces.filter((ns) => {
            return targetNamespace === ns.url && ns.key !== ATTRIBUTE_TARGET_NAMESPACE;
          });

        schemaTags.push({
          foundSchemaTag: schemaTag,
          foundLocalSchemaNamespace: wsdlObject.schemaNamespace,
          targetNamespace,
          tnsNamespace
        });
      });
    }
    schemasWithLocalDefinition = this.getSchemaInfoFromLocalDeclaredNamespacesDefinition(wsdlObject, typeElement,
      parserPlaceholder);
    if (schemasWithLocalDefinition) {
      schemasWithLocalDefinition.forEach((schema) => {
        schemaTags.push(schema);
      });
      targetNamespaces = schemaTags.map((tag) => {
        return tag.targetNamespace;
      });
      uniqueTargetNamespaces = this.getUniqueElementsFromArray(targetNamespaces);
      uniqueTargetNamespaces.forEach((uniqueTN) => {
        schemasToReturn.push(schemaTags.find((schema) => {
          return uniqueTN === schema.targetNamespace;
        }));
      });
    }
    else {
      return schemaTags;
    }
    return schemasToReturn;
  }

  /**
   * Returns a filtered array with no duplicates
   * @param {Array} array to get unique elements
   * @returns {Array} the filtered array
   */
  getUniqueElementsFromArray(array) {
    return array.filter((value, index, self) => {
      return self.indexOf(value) === index;
    });
  }

  /**
   * Returns the schema tag and namespace definition locally defined (inside the schema tag)
   * @param {WSDLObject} wsdlObject the wsdlObject parsed object
   * @param {object} type the type element from the wsdl (element tag)
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTE
   * @returns {[Element]} the information of the types
   */
  getSchemaInfoFromLocalDeclaredNamespacesDefinition(wsdlObject, type, parserPlaceholder) {
    if (wsdlObject.localSchemaNamespaces) {
      let result = [];
      for (let index = 0; index < wsdlObject.localSchemaNamespaces.length; index++) {
        let schemasInlocal =
          getArrayFrom(type[wsdlObject.localSchemaNamespaces[index].prefixFilter + SCHEMA_TAG]);

        schemasInlocal.forEach((foundSchema) => {
          result.push({
            foundSchemaTag: foundSchema,
            foundLocalSchemaNamespace: wsdlObject.localSchemaNamespaces[index],
            targetNamespace: getXMLAttributeByName(foundSchema,
              parserPlaceholder, ATTRIBUTE_TARGET_NAMESPACE)
          });
        });
      }
      return result;
    }
  }

  /**
   * Gets the wsdlobject elements defined in messages instead of
   * in the types tag.
   * creates elements for simple types complex types and elements of the wsdl
   * @param {object} parsedXML the binding operation object
   * @param {string} principalPrefix the principal prefix of document
   * @param {Array} elementsInTypes the elements from the types tag
   * @param {Array} simpleTypes the simple types from the types tag
   * @param {Array} complexTypes the complex types from the types tag
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTE
   * @param {string} wsdlRoot the corresponding wsdl root definitions or descriptions
   * @param {Log} log the log holding the XSD_* warnings of the schema conversion, which tell why a part does not
   *  resolve (optional)
   * @returns {[Element]} the information of the types
   */
  getElementsFromMessages(parsedXML, principalPrefix, elementsInTypes, simpleTypes, complexTypes, parserPlaceholder,
    wsdlRoot, log) {
    let filtered = '',
      newElements = [];
    const definitions = parsedXML[principalPrefix + wsdlRoot],
      messages = getArrayFrom(getXMLNodeByName(definitions, principalPrefix, MESSAGE_TAG));
    if (!messages) {
      return newElements;
    }
    filtered = messages.filter((message) => {
      let part = getXMLNodeByName(message, principalPrefix, ATTRIBUTE_PART) || {},
        hasPartKey = Object.keys(part).find((key) => {
          if (key === `${parserPlaceholder}type`) {
            return true;
          }
        });
      if (part.length > 1 || hasPartKey) {
        return message;
      }
    });

    filtered.forEach((message) => {
      let parts = [],
        wsdlElement = new Element();
      wsdlElement.name = getXMLAttributeByName(message, parserPlaceholder, ATTRIBUTE_NAME);
      MESSAGE_OF_ELEMENT.set(wsdlElement, message);
      wsdlElement.type = ANONIMOUS;
      wsdlElement.isComplex = true;
      wsdlElement.minOccurs = 0;
      wsdlElement.maxOccurs = 1;
      wsdlElement.children = [];
      parts = getArrayFrom(getXMLNodeByName(message, principalPrefix, ATTRIBUTE_PART));

      parts.forEach((part) => {
        let realPartTypeorelement = '',
          partNamespace,
          partPrefix,
          partType = getXMLAttributeByName(part, parserPlaceholder, ATTRIBUTE_TYPE),
          partName = getXMLAttributeByName(part, parserPlaceholder, ATTRIBUTE_NAME);
        if (!partType) {
          realPartTypeorelement = getXMLAttributeByName(part, parserPlaceholder, ATTRIBUTE_ELEMENT);
        }
        else {
          realPartTypeorelement = partType;
        }
        partNamespace = getQNameNamespace(realPartTypeorelement, [part, message, definitions]);
        partPrefix = getQNamePrefix(realPartTypeorelement);
        realPartTypeorelement = getQNameLocal(realPartTypeorelement);

        if (realPartTypeorelement) {
          const partAttribute = partType ? ATTRIBUTE_TYPE : ATTRIBUTE_ELEMENT;
          let builtIn = partType ? getBuiltInPartType(realPartTypeorelement, partNamespace) : undefined,
            // A user type named like a built-in (tns:date) is not the built-in; matching by local name alone, as
            // knownTypes does, is only the fallback for QNames of other namespaces.
            foundType = builtIn ? { typeOfType: IS_KNOWN_TYPE } :
              this.findMessageParameterAndType(realPartTypeorelement, elementsInTypes, simpleTypes, complexTypes,
                partNamespace, partAttribute, true);
          // A QName in no namespace, as with a prefix that is not declared (e.g. after a merge of imported WSDLs) or
          // an unprefixed name without a default namespace, must not hide a built-in.
          if (!foundType && partType && partNamespace === undefined &&
            XSD_PART_BUILT_INS.includes(realPartTypeorelement)) {
            builtIn = realPartTypeorelement;
            foundType = { typeOfType: IS_KNOWN_TYPE };
          }
          foundType = foundType || this.findMessageParameterAndType(realPartTypeorelement, elementsInTypes,
            simpleTypes, complexTypes, partNamespace, partAttribute);
          if (foundType.typeOfType === IS_KNOWN_TYPE) {
            let element = new Element();
            element.name = partName;
            element.type = realPartTypeorelement;
            if (builtIn && !isKnownType(builtIn)) {
              this.setBuiltInFacets(element, builtIn);
            }
            // Samples and validation of the accessor follow this built-in, whatever namespace named it.
            element.builtIn = builtIn;
            element.children = [];
            element.partName = partName;
            element.partKind = ATTRIBUTE_TYPE;
            // The label is the type as written; a prefix that is not declared is read as XSD, as the sample is.
            element.xsdType = { namespace: partNamespace === undefined ? XSD_NAMESPACE_URL : partNamespace,
              local: realPartTypeorelement, prefix: partPrefix };
            wsdlElement.children.push(element);
          }
          if (foundType.typeOfType === IS_COMPLEX_TYPE ||
            foundType.typeOfType === IS_SIMPLE_TYPE ||
            foundType.typeOfType === IS_ELEMENT) {
            let type = foundType.type;
            if (type) {
              let element = getShallowCopyOfObject(type);
              element.name = this.removeSchemaIDFromName(element.name);
              element.partName = partName;
              element.partKind = partType ? ATTRIBUTE_TYPE : ATTRIBUTE_ELEMENT;
              if (partType) {
                element.xsdType = { namespace: partNamespace, local: realPartTypeorelement, prefix: partPrefix };
              }
              wsdlElement.children.push(element);
            }
          }
          if (!foundType) {
            const { placeholder, warning } = this.getMissingPartElement(part, message, definitions, log);
            wsdlElement.children.push(placeholder);
            MESSAGE_PART_WARNINGS.set(wsdlElement, (MESSAGE_PART_WARNINGS.get(wsdlElement) || []).concat([warning]));
          }
        }
      });
      newElements.push(wsdlElement);
    });
    return newElements;
  }

  /**
   * Returns the placeholder of a message part whose element or type does not resolve (WSDL 1.1 section 2.3.1), which
   * keeps the part's place in the message, and the warning that reports it
   * @param {object} part the parsed part
   * @param {object} message the parsed message
   * @param {object} definitions the parsed definitions
   * @param {Log} log the log holding the XSD_* warnings of the schema conversion
   * @returns {object} { placeholder, warning }: the element itself for an element= part, an accessor named after
   *  the part for a type= part, as rpc names it; { code, message, details }
   */
  getMissingPartElement(part, message, definitions, log) {
    const partType = getAttributeByLocalName(part, ATTRIBUTE_TYPE),
      partName = getAttributeByLocalName(part, ATTRIBUTE_NAME),
      messageName = getAttributeByLocalName(message, ATTRIBUTE_NAME),
      kind = partType ? ATTRIBUTE_TYPE : ATTRIBUTE_ELEMENT,
      reference = partType || getAttributeByLocalName(part, ATTRIBUTE_ELEMENT),
      scopeNodes = [part, message, definitions],
      predicate = getMissingComponentPredicate(definitions, log, kind, getQNameLocal(reference),
        getQNameNamespace(reference, scopeNodes));
    let placeholder;
    if (partType) {
      placeholder = createMissingRootElement(String(partName), []);
      placeholder.missingReference = reference;
      // A literal header block takes its type's namespace, as one of a type that resolves does.
      placeholder.xsdType = { namespace: getQNameNamespace(reference, scopeNodes), local: getQNameLocal(reference),
        prefix: getQNamePrefix(reference) };
    }
    else {
      placeholder = createMissingRootElement(reference, scopeNodes);
    }
    placeholder.partName = partName;
    placeholder.partKind = kind;
    UNRESOLVED_PARTS.add(placeholder);
    return {
      placeholder,
      warning: {
        code: partType ? 'PART_TYPE_NOT_FOUND' : 'PART_ELEMENT_NOT_FOUND',
        message: `Part "${partName}" of message "${messageName}" references ${kind} "${reference}", which ` +
          (predicate === NOT_DEFINED_PREDICATE ? `${predicate} in the schema` : predicate) + '.',
        details: { wsdlMessage: messageName, part: partName }
      }
    };
  }

  /**
   * Gives the accessor of a part typed with an XSD built-in that knownTypes has no sample for the facets an
   * element of that type gets from xsd2jsonschema, or BUILT_IN_PART_SCHEMAS' where those sample invalid values
   * @param {Element} element the accessor
   * @param {string} builtIn the built-in's local name, e.g. dateTime
   * @returns {undefined} nothing
   */
  setBuiltInFacets(element, builtIn) {
    const schema = BUILT_IN_PART_SCHEMAS[builtIn] || getBuiltInSchema(builtIn);
    SIMPLE_TYPE_FACETS.forEach((facet) => { element[facet] = schema[facet]; });
  }

  /**
   * Finds the type of the parameter that could be:
   * element simple type complex type or an scalar type
   * in the types tag.
   * creates elements for simple types complex types and elements of the wsdl
   * @param {string} typeOrElementName the name of the parameter (type or element)
   * @param {Array} elementsInTypes the elements from the types tag
   * @param {Array} simpleTypes the simple types from the types tag
   * @param {Array} complexTypes the complex types from the types tag
   * @param {string} namespace the namespace of the parameter's QName, undefined when unknown
   * @param {string} partAttribute type or element, the part attribute that names the parameter
   * @param {boolean} skipKnownTypes true to look only among the schema's elements and types
   * @returns {[Object]} the type of the parameter and the object of the parameter
   */
  findMessageParameterAndType(typeOrElementName, elementsInTypes, simpleTypes, complexTypes, namespace,
    partAttribute, skipKnownTypes) {
    if (!skipKnownTypes && isKnownType(typeOrElementName)) {
      return {
        typeOfType: IS_KNOWN_TYPE
      };
    }
    const elementCandidates = [{ typeOfType: IS_ELEMENT, types: elementsInTypes }],
      typeCandidates = [
        { typeOfType: IS_SIMPLE_TYPE, types: simpleTypes },
        { typeOfType: IS_COMPLEX_TYPE, types: complexTypes }
      ],
      // Types and elements are separate symbol spaces (XML Schema 1 section 2.5); the other one is the lenient
      // fallback.
      candidates = partAttribute === ATTRIBUTE_TYPE ? typeCandidates.concat(elementCandidates) :
        elementCandidates.concat(typeCandidates),
      // Schemas can share local names, so the part's namespace is tried before the first match by name.
      matchers = [
        (type) => {
          return namespace !== undefined && type.namespace === namespace &&
            this.removeSchemaIDFromName(type.name) === typeOrElementName;
        },
        (type) => {
          return type.name === typeOrElementName;
        }
      ];
    for (const matcher of matchers) {
      for (const { typeOfType, types } of candidates) {
        const found = types ? types.find(matcher) : undefined;
        if (found) {
          return { typeOfType, type: found };
        }
      }
    }
    return '';
  }

  /**
   * identifies the namespaces that we have to add to the schema
   * so the xsd2json conversion success.
   * @param {Array} wsdlAllNamespaces All the namespaces in the WSDL document
   * @param {object} schemaTag the wsdl schema information object
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {array} the namespaces to add into the schema
   */
  getAdditionalNamespaces(wsdlAllNamespaces, schemaTag, parserPlaceholder) {
    if (!wsdlAllNamespaces) {
      return [];
    }
    let additional = new Set();
    traverseUtility(schemaTag).forEach((property) => {
      if (property && property[parserPlaceholder + 'type']) {
        let prefix = getQNamePrefix(property[parserPlaceholder + 'type']),
          found = wsdlAllNamespaces.find((namespace) => {
            return namespace.key === prefix;
          });
        if (found) {
          additional.add(found);
        }
      }
    });
    return [...additional];
  }

  /**
   * Takes the schema object add the needed namespaces
   * and return the xml of the schema
   * @param {object} schemaTag the wsdl schema information object
   * @param {NameSpace} schemaNamespace  the schema namespace information from the wsdl
   * @param {NameSpace} tnsNamespaceURL  the this namespace url
   * @param {array} tnsNamespace the this namespace object
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @param {Array} wsdlAllNamespaces All the namespaces in the WSDL document
   * @returns {string} the xml representation of the object
   */
  getXMLSchemaProcessed(schemaTag, schemaNamespace, tnsNamespaceURL, tnsNamespace, parserPlaceholder,
    wsdlAllNamespaces) {
    // A deep copy, as the QNames are rewritten and the elements are later built from the parsed WSDL.
    let localSchemaTag = getDeepCopyOfObject(schemaTag),
      objectSchema = {},
      schema,
      additionalNS;
    const sourceScope = this.getSchemaSourceScope(schemaTag, wsdlAllNamespaces, parserPlaceholder);
    this.recordCopiedNodes(localSchemaTag, schemaTag);
    if (schemaNamespace.key === '') {
      localSchemaTag[parserPlaceholder + XML_NAMESPACE] = undefined;
    }
    // Sibling schemas sharing an XSD prefix give it no url, and their own declarations must then stay.
    else if (schemaNamespace.url) {
      localSchemaTag[parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR + schemaNamespace.key] =
        schemaNamespace.url;
    }
    if (tnsNamespace && tnsNamespace.length > 0) {
      // assign tns namespace for current schema if present at wsdl root level
      tnsNamespace.forEach((sameURLNS) => {
        localSchemaTag[parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR + sameURLNS.key] = sameURLNS.url;
      });
    }
    else {
      localSchemaTag[parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR + 'tns'] = tnsNamespaceURL;
    }
    additionalNS = this.getAdditionalNamespaces(wsdlAllNamespaces, schemaTag, parserPlaceholder);
    additionalNS.forEach((namespace) => {
      if (!localSchemaTag[parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR + namespace.key]) {
        localSchemaTag[parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR + namespace.key] = namespace.url;
      }
    });
    this.normalizeSchemaQNames(localSchemaTag, sourceScope, tnsNamespaceURL, parserPlaceholder);
    if (!this.schemaDeclarations.has(tnsNamespaceURL)) {
      this.schemaDeclarations.set(tnsNamespaceURL, this.getNamespaceDeclarations(localSchemaTag, parserPlaceholder));
    }
    objectSchema = {};
    objectSchema[schemaNamespace.prefixFilter + SCHEMA_TAG] = this.getSchemaForSampleGeneration(localSchemaTag,
      schemaNamespace, tnsNamespaceURL, parserPlaceholder);
    schema = this.parseObjectToXML(objectSchema);
    REPLACE_CASES.forEach((replaceCase) => {
      schema = this.replaceTagInSchema(schema, schemaNamespace, replaceCase.tagName, replaceCase.newTagName);
    });
    return schema;
  }

  /**
   * Returns the namespaces in scope on a schema tag of the WSDL: those of the WSDL root, overridden by the ones
   * the schema tag declares
   * @param {object} schemaTag the parsed schema tag
   * @param {Array} wsdlAllNamespaces All the namespaces in the WSDL document
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {object} the namespace of each prefix, '' for the default namespace
   */
  getSchemaSourceScope(schemaTag, wsdlAllNamespaces, parserPlaceholder) {
    const scope = {};
    (Array.isArray(wsdlAllNamespaces) ? wsdlAllNamespaces : []).forEach((namespace) => {
      if (namespace.key !== ATTRIBUTE_TARGET_NAMESPACE) {
        scope[namespace.isDefault ? '' : namespace.key] = namespace.url;
      }
    });
    return { ...scope, ...this.getNamespaceDeclarations(schemaTag, parserPlaceholder) };
  }

  /**
   * Returns the namespaces a node declares
   * @param {object} node the parsed node
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {object} the namespace of each declared prefix, '' for the default namespace
   */
  getNamespaceDeclarations(node, parserPlaceholder) {
    const defaultKey = parserPlaceholder + XML_NAMESPACE,
      prefixedKey = defaultKey + XML_NAMESPACE_SEPARATOR,
      declarations = {};
    Object.keys(node).forEach((key) => {
      if (node[key] === undefined) {
        return;
      }
      if (key === defaultKey) {
        declarations[''] = String(node[key]);
      }
      else if (key.startsWith(prefixedKey)) {
        declarations[key.slice(prefixedKey.length)] = String(node[key]);
      }
    });
    return declarations;
  }

  /**
   * Records each node of a copy of a schema tag with the parsed node it was copied from, as only a parsed node
   * gives the document order of its children
   * @param {object} copy the copy or one of its nodes
   * @param {object} parsed the parsed node it was copied from
   * @returns {undefined} nothing
   */
  recordCopiedNodes(copy, parsed) {
    if (!this.parsedNodes || !copy || typeof copy !== 'object' || !parsed || typeof parsed !== 'object') {
      return;
    }
    if (!Array.isArray(copy)) {
      this.parsedNodes.set(copy, this.parsedNodes.get(parsed) || parsed);
    }
    Object.keys(copy).forEach((key) => {
      this.recordCopiedNodes(copy[key], parsed[key]);
    });
  }

  /**
   * Rewrites the QNames of a copy of a schema tag with prefixes its schema tag declares, and moves the namespace
   * declarations of its descendants to the schema tag. xsd2jsonschema resolves every QName with the schema tag's
   * declarations only, and applies a nested declaration to the whole schema.
   * @param {object} schemaTag the copy of the schema tag, with the namespaces added for the conversion
   * @param {object} sourceScope the namespaces in scope on the schema tag in the WSDL
   * @param {string} targetNamespace the target namespace of the schema
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {undefined} nothing, the copy is changed in place
   */
  normalizeSchemaQNames(schemaTag, sourceScope, targetNamespace, parserPlaceholder) {
    const prefixedKey = parserPlaceholder + XML_NAMESPACE + XML_NAMESPACE_SEPARATOR,
      { '': rootDefault, ...rootBindings } = this.getNamespaceDeclarations(schemaTag, parserPlaceholder),
      // A namespace no schema of the WSDL defines (typically the WSDL one) holds no type, so a QName resolving to
      // it is a sloppy reference, kept as written so that it resolves as it does today.
      isUnknownNamespace = (uri) => {
        return uri !== XSD_NAMESPACE_URL && this.knownSchemaNamespaces !== undefined &&
          !this.knownSchemaNamespaces.has(uri);
      },
      declare = (prefix, uri) => {
        schemaTag[prefixedKey + prefix] = uri;
        rootBindings[prefix] = uri;
      },
      getPrefixForNamespace = (uri, writtenPrefix) => {
        let prefix = Object.keys(rootBindings).find((key) => { return rootBindings[key] === uri; });
        if (prefix === undefined) {
          prefix = [writtenPrefix, uri === XSD_NAMESPACE_URL ? 'xsd' : ''].find((candidate) => {
            return candidate && rootBindings[candidate] === undefined;
          });
          for (let index = 0; prefix === undefined; index++) {
            prefix = rootBindings['ns' + index] === undefined ? 'ns' + index : undefined;
          }
          declare(prefix, uri);
        }
        return prefix;
      },
      rewriteQName = (qName, scope) => {
        const prefix = getQNamePrefix(qName),
          uri = scope[prefix];
        if (prefix === XML_PREFIX || uri === undefined || uri === '') {
          return qName;
        }
        if (prefix === '') {
          // Without the default XSD declaration, xsd2jsonschema reads unprefixed names in the target namespace,
          // which keeps tolerating own types written unprefixed but loses the built-ins.
          if (uri === XSD_NAMESPACE_URL && !XSD_BUILT_IN_TYPES.has(qName)) {
            return qName;
          }
          if (uri !== XSD_NAMESPACE_URL && (uri === (rootDefault || targetNamespace) || isUnknownNamespace(uri))) {
            return qName;
          }
        }
        else if (rootBindings[prefix] === uri || rootBindings[prefix] !== undefined && isUnknownNamespace(uri)) {
          return qName;
        }
        return getPrefixForNamespace(uri, prefix) + XML_NAMESPACE_SEPARATOR + getQNameLocal(qName);
      },
      visit = (node, scope) => {
        if (Array.isArray(node)) {
          node.forEach((item) => { visit(item, scope); });
          return;
        }
        if (!node || typeof node !== 'object') {
          return;
        }
        const nodeScope = { ...scope, ...this.getNamespaceDeclarations(node, parserPlaceholder) };
        Object.keys(node).filter((key) => { return key.startsWith(prefixedKey); }).forEach((key) => {
          const prefix = key.slice(prefixedKey.length);
          // Moved to the schema tag when free, so that prefixed attribute names such as wsdl:arrayType stay declared.
          if (rootBindings[prefix] === undefined && nodeScope[prefix] !== undefined) {
            declare(prefix, nodeScope[prefix]);
          }
          delete node[key];
        });
        QNAME_ATTRIBUTES.forEach((attribute) => {
          const key = parserPlaceholder + attribute;
          if (typeof node[key] === 'string') {
            node[key] = rewriteQName(node[key], nodeScope);
          }
        });
        QNAME_LIST_ATTRIBUTES.forEach((attribute) => {
          const key = parserPlaceholder + attribute,
            qNames = typeof node[key] === 'string' ? node[key].split(/\s+/).filter(Boolean) : [],
            rewritten = qNames.map((qName) => { return rewriteQName(qName, nodeScope); });
          if (rewritten.some((qName, index) => { return qName !== qNames[index]; })) {
            node[key] = rewritten.join(' ');
          }
        });
        // wsdl:arrayType names the member type of a SOAP-encoded array, which becomes an element type.
        Object.keys(node).filter((key) => {
          return key.startsWith(parserPlaceholder) && key.endsWith(':arrayType') && typeof node[key] === 'string';
        }).forEach((key) => {
          const value = node[key].trim(),
            bracket = value.indexOf('[');
          node[key] = rewriteQName(bracket < 0 ? value : value.slice(0, bracket).trim(), nodeScope) +
            (bracket < 0 ? '' : value.slice(bracket));
        });
        Object.keys(node).forEach((key) => {
          if (!key.startsWith(parserPlaceholder)) {
            visit(node[key], nodeScope);
          }
        });
      };
    Object.keys(schemaTag).forEach((key) => {
      if (!key.startsWith(parserPlaceholder)) {
        visit(schemaTag[key], sourceScope);
      }
    });
  }

  /**
   * Returns the copy of a schema tag that xsd2jsonschema converts to generate samples. Its content models are
   * indexed without wildcards first, so that samples can repeat the particles the copy only has once.
   * @param {object} schemaTag the schema tag with the namespaces added for the conversion
   * @param {NameSpace} schemaNamespace the XSD namespace of the schema
   * @param {string} targetNamespace the target namespace of the schema
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {object} the copy
   */
  getSchemaForSampleGeneration(schemaTag, schemaNamespace, targetNamespace, parserPlaceholder) {
    const prefixFilter = schemaNamespace.prefixFilter,
      literalArrays = this.getSchemaWithLiteralSoapArrays(schemaTag, prefixFilter, parserPlaceholder),
      withoutWildcards = this.getSchemaWithoutWildcards(literalArrays, prefixFilter, this.parsedNodes),
      // The copy can lose the declaration of the XSD prefix (a default namespace, or a url the WSDL root does not
      // declare), but the schema's QNames with that prefix still resolve to XSD.
      declarations = {
        ...withoutWildcards,
        [parserPlaceholder + XML_NAMESPACE + (schemaNamespace.key ? XML_NAMESPACE_SEPARATOR + schemaNamespace.key :
          '')]: schemaNamespace.url || XSD_NAMESPACE_URL
      },
      schema = this.particleIndex ?
        this.particleIndex.addSchema(withoutWildcards, prefixFilter, targetNamespace, declarations) :
        undefined;
    return this.getSchemaWithSingleOccurrences(withoutWildcards, prefixFilter, parserPlaceholder, schema);
  }

  /**
   * Returns a copy of a schema tag in which every SOAP-encoded array type (a complexContent restriction of an Array
   * type with a wsdl:arrayType attribute) is a sequence of repeated <item> members of the array's member type.
   * xsd2jsonschema cannot resolve soapenc:Array, and SOAP 1.1 section 5.4.2 puts the members in child elements.
   * The ParticleIndex records each rewritten type with its arrayType, so samples can label it.
   * @param {object} schemaTag the schema tag with its QNames normalized
   * @param {string} prefixFilter the XSD prefix filter of the schema, e.g. 'xsd:'
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @returns {object} the copy, the schema tag itself when it has no such array
   */
  getSchemaWithLiteralSoapArrays(schemaTag, prefixFilter, parserPlaceholder) {
    const complexContentKey = prefixFilter + 'complexContent',
      restrictionKey = prefixFilter + 'restriction',
      attributeKey = prefixFilter + 'attribute',
      particleIndex = this.particleIndex,
      getArrayType = (restriction) => {
        const attributes = getArrayFrom(restriction[attributeKey]) || [],
          values = attributes.map((attribute) => {
            const key = attribute && typeof attribute === 'object' ? Object.keys(attribute).find((attributeName) => {
              return attributeName.startsWith(parserPlaceholder) && attributeName.endsWith(':arrayType');
            }) : undefined;
            return key ? String(attribute[key]).trim() : undefined;
          });
        return parseSoapArrayType(values.find(Boolean));
      },
      // An array of arrays ("xsd:string[][]") has members that are arrays themselves (SOAP 1.1 section 5.4.2.2).
      getMembers = (arrayType) => {
        const member = {
          [parserPlaceholder + 'name']: 'item',
          [parserPlaceholder + 'minOccurs']: '0',
          [parserPlaceholder + 'maxOccurs']: 'unbounded'
        };
        if (arrayType.ranks.length === 0) {
          member[parserPlaceholder + 'type'] = arrayType.itemType;
        }
        else {
          const memberType = {},
            memberArrayType = { itemType: arrayType.itemType, ranks: arrayType.ranks.slice(0, -1),
              dimensions: arrayType.ranks[arrayType.ranks.length - 1] };
          memberType[prefixFilter + 'sequence'] = getMembers(memberArrayType);
          member[prefixFilter + 'complexType'] = memberType;
          particleIndex.addSoapArray(memberType, memberArrayType);
        }
        return { [prefixFilter + 'element']: member };
      };
    let changed = false,
      copy;
    /* eslint-disable no-invalid-this */
    copy = traverseUtility(schemaTag).map(function (value) {
      const complexContent = value && typeof value === 'object' && !Array.isArray(value) ?
          _.castArray(value[complexContentKey])[0] : undefined,
        restriction = complexContent && typeof complexContent === 'object' ?
          _.castArray(complexContent[restrictionKey])[0] : undefined,
        base = restriction && typeof restriction === 'object' ? restriction[parserPlaceholder + 'base'] : undefined,
        arrayType = typeof base === 'string' && getQNameLocal(base) === 'Array' ?
          getArrayType(restriction) : undefined;
      if (!arrayType) {
        return;
      }
      let literal = { ...value };
      delete literal[complexContentKey];
      literal[prefixFilter + 'sequence'] = getMembers(arrayType);
      particleIndex.addSoapArray(literal, arrayType);
      changed = true;
      this.update(literal, true);
    });
    /* eslint-enable no-invalid-this */
    if (!changed) {
      return schemaTag;
    }
    this.recordCopiedNodes(copy, schemaTag);
    return copy;
  }

  /**
   * Returns a copy of a schema tag without its <any> wildcards, which xsd2jsonschema cannot convert inside a choice
   * and samples never fill. A sequence or choice branch of a choice that held only wildcards, directly or through
   * nested sequences and choices, is left out too. Only the nodes that held a wildcard, and their ancestors, are
   * copied; the input is not changed. <anyAttribute> is kept.
   * @param {object} schemaTag the parsed schema tag
   * @param {string} prefixFilter the XSD prefix filter of the schema, e.g. 'xsd:' or '' for a default namespace
   * @param {WeakMap} parsedNodes filled with each copied node and the parsed node it was copied from (optional)
   * @returns {object} the copy, the schema tag itself when it has no wildcard
   */
  getSchemaWithoutWildcards(schemaTag, prefixFilter, parsedNodes) {
    const anyKey = prefixFilter + 'any',
      choiceKey = prefixFilter + 'choice',
      branchKeys = [prefixFilter + 'sequence', choiceKey],
      particleKeys = ['element', 'sequence', 'choice', 'all', 'group'].map((tag) => { return prefixFilter + tag; }),
      emptied = new WeakSet(),
      // xsd2jsonschema samples the first branch of a choice even when it is empty, and then writes broken XML.
      holdsOnlyEmptied = (copy) => {
        return Object.keys(copy).every((key) => {
          return !particleKeys.includes(key) ||
            branchKeys.includes(key) && _.castArray(copy[key]).every((child) => { return emptied.has(child); });
        });
      },
      copyWithoutWildcards = (node, nodeKey) => {
        if (!node || typeof node !== 'object') {
          return node;
        }
        if (Array.isArray(node)) {
          const items = node.map((item) => { return copyWithoutWildcards(item, nodeKey); });
          return items.some((item, position) => { return item !== node[position]; }) ? items : node;
        }
        const copy = {};
        let changed = false;
        Object.keys(node).forEach((key) => {
          if (key === anyKey) {
            changed = true;
            return;
          }
          let value = copyWithoutWildcards(node[key], key);
          if (nodeKey === choiceKey && branchKeys.includes(key)) {
            const branches = _.castArray(node[key]),
              kept = _.castArray(value).filter((branch) => { return !emptied.has(branch); });
            if (kept.length === 0) {
              changed = true;
              return;
            }
            value = kept.length === branches.length ? value : (kept.length === 1 ? kept[0] : kept);
          }
          copy[key] = value;
          changed = changed || copy[key] !== node[key];
        });
        if (!changed) {
          return node;
        }
        if (holdsOnlyEmptied(copy)) {
          emptied.add(copy);
        }
        if (parsedNodes) {
          parsedNodes.set(copy, parsedNodes.get(node) || node);
        }
        return copy;
      };
    return copyWithoutWildcards(schemaTag);
  }

  /**
   * Returns a copy of a schema tag in which the particles xsd2jsonschema cannot convert repeated occur once:
   * sequences, choices, group refs, wildcards and elements of a built-in or anonymous type. A repeated choice is
   * replaced by its branches, so that every branch a sample may show is converted. The input is not changed.
   * @param {object} schemaTag the parsed schema tag
   * @param {string} prefixFilter the XSD prefix filter of the schema, e.g. 'xsd:'
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @param {object} schema the schema as indexed by the ParticleIndex (optional), which resolves element refs
   * @returns {object} the copy
   */
  getSchemaWithSingleOccurrences(schemaTag, prefixFilter, parserPlaceholder, schema) {
    const indexedSchema = schema || new ParticleIndex(parserPlaceholder).addSchema(schemaTag, prefixFilter,
        getXMLAttributeByName(schemaTag, parserPlaceholder, ATTRIBUTE_TARGET_NAMESPACE)),
      maxOccursKey = parserPlaceholder + MAX_OCCURS_ATTRIBUTE,
      choiceKey = prefixFilter + 'choice',
      sequenceKey = prefixFilter + 'sequence',
      isRepeated = (node) => { return getCopies(node, parserPlaceholder) > 1; },
      getTag = (context) => {
        return context.parent && Array.isArray(context.parent.node) ? context.parent.key : context.key;
      },
      getScope = (context) => {
        const links = [];
        for (let current = context; current; current = current.parent) {
          if (current.node && typeof current.node === 'object' && !Array.isArray(current.node)) {
            links.push({ node: current.node, tag: getTag(current) });
          }
        }
        return links.reduceRight((parent, { node, tag }) => { return { node, tag, parent }; }, undefined);
      },
      // Branch sequences are flattened too, because xsd2jsonschema rejects a required sequence in a sequence.
      mergeBranches = (target, particle) => {
        Object.keys(particle).forEach((key) => {
          if (key.startsWith(parserPlaceholder) || key === prefixFilter + 'annotation') {
            return;
          }
          if (key === sequenceKey) {
            [].concat(particle[key]).forEach((branch) => {
              if (branch && typeof branch === 'object') {
                mergeBranches(target, branch);
              }
            });
            return;
          }
          target[key] = target[key] === undefined ? particle[key] :
            [].concat(target[key], particle[key]);
        });
      },
      // A repeated choice becomes its branches: merged into a parent sequence, or else into a new sequence that
      // takes the choice's place, so that a choice around it still finds it where its first branch was.
      spliceRepeatedChoices = (node, isSequence) => {
        const choices = [].concat(node[choiceKey]),
          kept = choices.filter((choice) => { return !isRepeated(choice); }),
          keys = Object.keys(node),
          spliced = {},
          target = isSequence ? spliced : {};
        keys.forEach((key) => {
          if (key === choiceKey) {
            if (!isSequence && node[sequenceKey] === undefined) {
              spliced[sequenceKey] = target;
            }
            if (kept.length > 0) {
              spliced[choiceKey] = kept.length === 1 ? kept[0] : kept;
            }
          }
          else if (key === sequenceKey && !isSequence) {
            spliced[sequenceKey] = keys.indexOf(choiceKey) < keys.indexOf(sequenceKey) ?
              [target].concat(node[sequenceKey]) :
              [].concat(node[sequenceKey], [target]);
          }
          else {
            spliced[key] = node[key];
          }
        });
        choices.filter(isRepeated).forEach((choice) => { mergeBranches(target, choice); });
        return spliced;
      };
    /* eslint-disable no-invalid-this */
    return traverseUtility(schemaTag).map(function (value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return;
      }
      const isSequence = getTag(this) === sequenceKey;
      let copy = value;
      // Branches can hold repeated choices again, so the splice repeats until none is left.
      while (copy[choiceKey] !== undefined && [].concat(copy[choiceKey]).some(isRepeated)) {
        copy = spliceRepeatedChoices(copy, isSequence);
      }
      // A named type keeps maxOccurs because stripping it fails the schema validation of real WSDLs (hrextract);
      // xsd2jsonschema already reduces those to one occurrence, and the ParticleIndex still counts them.
      if (isRepeated(copy) && !(getTag(this) === prefixFilter + 'element' &&
        indexedSchema.index.keepsMaxOccurs(copy, getScope(this), indexedSchema))) {
        copy = { ...copy };
        delete copy[maxOccursKey];
      }
      if (copy !== value) {
        this.update(copy);
      }
    });
    /* eslint-enable no-invalid-this */
  }

  /**
   * Records on each Element the order in which a sample writes its children, with the copies of every repeating
   * particle (Element.childOccurrences), the type of its declaration (Element.xsdType, Element.soapArray) and its
   * fixed or default value (Element.valueConstraint)
   * @param {object} allElements the elements and complex types built from the schemas
   * @returns {undefined} nothing
   */
  planOccurrences(allElements) {
    const planner = new OccurrencePlanner(this.particleIndex);
    allElements.elements.forEach((element) => {
      const valueConstraint = this.particleIndex.getElementValueConstraint(element.namespace, element.name);
      this.particleIndex.setElementType(element, this.particleIndex.getElementType(element.namespace, element.name));
      if (valueConstraint !== undefined) {
        element.valueConstraint = valueConstraint;
      }
      planner.plan(element, this.particleIndex.getElementModel(element.namespace, element.name),
        this.particleIndex.getElementAttributes(element.namespace, element.name));
    });
    allElements.complexTypeElements.forEach((element) => {
      const name = this.removeSchemaIDFromName(element.name);
      this.particleIndex.setElementType(element,
        { soapArray: this.particleIndex.getComplexTypeSoapArray(element.namespace, name) });
      planner.plan(element, this.particleIndex.getComplexTypeModel(element.namespace, name),
        this.particleIndex.getComplexTypeAttributes(element.namespace, name));
    });
  }

  /**
   * Takes an schema in string xml and replace the tagName with newTagName
   * @param {string} schema schema in xml representation
   * @param {object} schemaNamespace the schema information (prefix)
   * @param {string} tagName the tag to substitute
   * @param {string} newTagName the new tag
   * @returns {string} the modified string xml
   */
  replaceTagInSchema(schema, schemaNamespace, tagName, newTagName) {
    if (!schema.includes(`<${schemaNamespace.prefixFilter}${tagName}>`)) {
      return schema;
    }
    let newSchema;
    if (schemaNamespace.prefixFilter !== '') {
      let openTagRegexp = new RegExp(`<${schemaNamespace.prefixFilter}?${tagName}>`, 'g'),
        closeTagRegexp = new RegExp(`</${schemaNamespace.prefixFilter}?${tagName}>`, 'g');
      newSchema = schema.replace(openTagRegexp, `<${schemaNamespace.prefixFilter}${newTagName}>`);
      newSchema = newSchema.replace(closeTagRegexp, `</${schemaNamespace.prefixFilter}${newTagName}>`);
    }
    else {
      let openTagRegexp = new RegExp(`<${tagName}>`, 'g'),
        closeTagRegexp = new RegExp(`</${tagName}>`, 'g');
      newSchema = schema.replace(openTagRegexp, `<${newTagName}>`);
      newSchema = newSchema.replace(closeTagRegexp, `</${newTagName}>`);
    }

    return newSchema;
  }

  /**
   * Takes a jsonObject and parses to xml
   * @param {object} jsonObject the object to convert into xml
   * @returns {string} the xml representation of the object
   */
  parseObjectToXML(jsonObject) {
    if (jsonObject === null || jsonObject === undefined) {
      throw new UserError('Provided WSDL definition is invalid.');
    }
    let parser = new XMLBuilder(parserOptions),
      xml = parser.build(jsonObject);
    return xml;
  }

  /**
   * Build the WSDLObject elements
   * @param {string} jsonSchema the parsed jsonSchema
   * @param {string} schemaTagInformation the schema tag information
   * @param {string} parserPlaceholder the corresponding parser prefix for ATTRIBUTEs
   * @param {Array} elements the WSDL Schema Elements objects
   * @param {Array} simpleTypeElements the WSDL Schema simple types objects
   * @param {Array} complexTypeElements the WSDL Schema complex types objects
   * @param {Array} groupElements the WSDL Schema group objects
   * @returns {[Element]} the information of the types
   */
  getWSDLElementsFromJsonSchema({ jsonSchema, schemaTagInformation, parserPlaceholder, elements,
    simpleTypeElements, complexTypeElements, groupElements, globalAttributesElements, currentSchemaIndex }) {
    if (!jsonSchema || typeof jsonSchema !== 'object') {
      return {
        elements: [],
        simpleTypeElements: [],
        complexTypeElements: []
      };
    }
    let complexTypesFromCurrentTag = [],
      simpleTypesFromCurrentTag = [],
      elementTypesFromCurrentTag = [],
      groupsFromCurrentTag = [],
      globalAttributesFromCurrentTag = [],
      jsonSchemaComplexTypesFromCurrentTag,
      jsonSchemaSimpleTypesFromCurrentTag,
      jsonSchemaGroupsFromCurrentTag,
      jsonSchemaGlobalAttributesFromCurrentTag,
      previousPlusCurrentSimple,
      previousPlusCurrentComplex,
      jsonSchemaElementsFromCurrentTag,
      targetNamespace = schemaTagInformation.targetNamespace,
      schemaPrefixFilter = schemaTagInformation.foundLocalSchemaNamespace.prefixFilter,
      jsonSchemaClxTypesProcessed,
      jsonSchemaGroupsProcessed,
      jsonSchemaGlobalAttributesProcessed,
      jsonSchemaSimpleTypesProcessed;
    const definitionsNames = Object.keys(jsonSchema.definitions),
      globalAttributes = jsonSchema.globalAttributes ?
        Object.keys(jsonSchema.globalAttributes) :
        [],
      scTag = schemaTagInformation.foundSchemaTag,
      schemaAttributes = this.getSchemaAttributes(schemaTagInformation);

    // set current tnsNamespace under this
    this.tnsNamespace = schemaTagInformation.tnsNamespace;

    complexTypesFromCurrentTag = getArrayFrom(this.getComplexTypesFromSchema(scTag, schemaPrefixFilter));
    simpleTypesFromCurrentTag = getArrayFrom(this.getSimpleTypesFromSchema(scTag, schemaPrefixFilter));
    elementTypesFromCurrentTag = getArrayFrom(this.getElementsFromSchema(scTag, schemaPrefixFilter));
    groupsFromCurrentTag = getArrayFrom(this.getGroupsFromSchema(scTag, schemaPrefixFilter));
    globalAttributesFromCurrentTag = getArrayFrom(this.getGlobalAttributesFromSchema(scTag, schemaPrefixFilter));

    complexTypesFromCurrentTag = complexTypesFromCurrentTag ? complexTypesFromCurrentTag : [];
    simpleTypesFromCurrentTag = simpleTypesFromCurrentTag ? simpleTypesFromCurrentTag : [];
    elementTypesFromCurrentTag = elementTypesFromCurrentTag ? elementTypesFromCurrentTag : [];
    groupsFromCurrentTag = groupsFromCurrentTag ? groupsFromCurrentTag : [];
    globalAttributesFromCurrentTag = globalAttributesFromCurrentTag ? globalAttributesFromCurrentTag : [];

    jsonSchemaElementsFromCurrentTag = this.getTypesFromDefinitions(jsonSchema, elementTypesFromCurrentTag,
      definitionsNames, parserPlaceholder, currentSchemaIndex);
    jsonSchemaComplexTypesFromCurrentTag = this.getTypesFromDefinitions(jsonSchema, complexTypesFromCurrentTag,
      definitionsNames, parserPlaceholder, currentSchemaIndex);
    jsonSchemaSimpleTypesFromCurrentTag = this.getTypesFromDefinitions(jsonSchema, simpleTypesFromCurrentTag,
      definitionsNames, parserPlaceholder, currentSchemaIndex);
    jsonSchemaGroupsFromCurrentTag = this.getTypesFromDefinitions(jsonSchema, groupsFromCurrentTag,
      definitionsNames, parserPlaceholder, currentSchemaIndex);
    jsonSchemaGlobalAttributesFromCurrentTag = this.getTypesFromGlobaAttributes(
      jsonSchema,
      globalAttributesFromCurrentTag,
      globalAttributes,
      parserPlaceholder,
      currentSchemaIndex
    );

    jsonSchemaClxTypesProcessed = this.getPreviousProcessedDefinitionsFromJsonSchema(jsonSchema,
      complexTypeElements,
      definitionsNames);
    jsonSchemaSimpleTypesProcessed = this.getPreviousProcessedDefinitionsFromJsonSchema(jsonSchema,
      simpleTypeElements,
      definitionsNames);
    jsonSchemaGroupsProcessed = this.getPreviousProcessedDefinitionsFromJsonSchema(jsonSchema,
      groupElements,
      definitionsNames);
    jsonSchemaGlobalAttributesProcessed = this.getPreviousProcessedDefinitionsFromJsonSchema(jsonSchema,
      globalAttributesElements,
      definitionsNames);

    if (jsonSchemaSimpleTypesFromCurrentTag && jsonSchemaSimpleTypesFromCurrentTag.length > 0) {
      this.processComplexOrSimpleTypesToElement(jsonSchemaSimpleTypesFromCurrentTag, targetNamespace,
        simpleTypeElements, schemaAttributes);
    }

    if (jsonSchemaGroupsFromCurrentTag && jsonSchemaGroupsFromCurrentTag.length > 0) {
      this.processComplexOrSimpleTypesToElement(jsonSchemaGroupsFromCurrentTag, targetNamespace, groupElements,
        schemaAttributes);
    }

    previousPlusCurrentSimple = jsonSchemaSimpleTypesFromCurrentTag.concat(jsonSchemaSimpleTypesProcessed);
    previousPlusCurrentSimple = previousPlusCurrentSimple.concat(jsonSchemaGroupsFromCurrentTag);
    previousPlusCurrentSimple = previousPlusCurrentSimple.concat(jsonSchemaGroupsProcessed);

    if (jsonSchemaGlobalAttributesFromCurrentTag && jsonSchemaGlobalAttributesFromCurrentTag.length > 0) {
      this.processComplexOrSimpleTypesToElement(jsonSchemaGlobalAttributesFromCurrentTag,
        jsonSchemaClxTypesProcessed,
        jsonSchemaSimpleTypesProcessed, targetNamespace, globalAttributesElements, schemaAttributes);
    }

    previousPlusCurrentSimple = previousPlusCurrentSimple.concat(jsonSchemaGlobalAttributesFromCurrentTag);
    previousPlusCurrentSimple = previousPlusCurrentSimple.concat(jsonSchemaGlobalAttributesProcessed);
    previousPlusCurrentSimple = previousPlusCurrentSimple.concat(this.getOtherGlobalAttributes(jsonSchema,
      jsonSchemaGlobalAttributesFromCurrentTag));

    if (jsonSchemaComplexTypesFromCurrentTag && jsonSchemaComplexTypesFromCurrentTag.length > 0) {
      // Unlike elements, complex types keep their references, so their attributes resolve while they are built.
      this.attributeTypes = previousPlusCurrentSimple;
      try {
        this.processComplexOrSimpleTypesToElement(jsonSchemaComplexTypesFromCurrentTag,
          targetNamespace, complexTypeElements, schemaAttributes);
      }
      finally {
        this.attributeTypes = undefined;
      }
    }

    previousPlusCurrentComplex = jsonSchemaComplexTypesFromCurrentTag.concat(jsonSchemaClxTypesProcessed);

    if (jsonSchemaElementsFromCurrentTag && jsonSchemaElementsFromCurrentTag.length > 0) {
      this.processElementsToWSDElements(jsonSchemaElementsFromCurrentTag, previousPlusCurrentComplex,
        previousPlusCurrentSimple, targetNamespace, elements, schemaAttributes);
    }
    return {
      elements,
      simpleTypeElements,
      complexTypeElements,
      groupElements,
      globalAttributes
    };
  }

  /**
   * Process the wsdl elements into WSDLObject elements
   * always returns an array
   * @param {Array} elementsFromWSDL the elements from the schema
   * @param {object} complexTypes the list of processed complex types
   * @param {object} simpleTypes the list of processed simple types
   * @param {object} targetNamespace the found namespace in wsdl
   * @param {string} elements the elements to fill in
   * @param {object} schemaAttributes schema attributes corresponding to current elements
   * @returns {undefined} returns nothing
   */
  processElementsToWSDElements(elementsFromWSDL, complexTypes, simpleTypes, targetNamespace, elements,
    schemaAttributes = {}) {
    let sorted = sortElementsAccordingToDependencies(elementsFromWSDL);
    sorted.forEach((element) => {
      let wsdlElement = new Element(),
        lookedReferences = [];
      this.searchAndAssignComplex(element,
        complexTypes,
        simpleTypes, elements, lookedReferences, true);
      wsdlElement.namespace = targetNamespace;
      wsdlElement.name = this.removeSchemaIDFromName(element.name);
      wsdlElement.type = this.getTypeOfElement(element);
      wsdlElement.isComplex = wsdlElement.type === 'complex';
      wsdlElement.isElement = true;
      wsdlElement.minOccurs = this.getMinOccursOfElement(element, wsdlElement.name);
      wsdlElement.maxOccurs = this.getMaxOccursOfElement(element, wsdlElement.name);
      wsdlElement.minimum = element.minimum;
      wsdlElement.maximum = element.maximum;
      wsdlElement.maxLength = element.maxLength;
      wsdlElement.minLength = element.minLength;
      wsdlElement.contentEncoding = element.contentEncoding;
      wsdlElement.pattern = element.pattern;
      wsdlElement.enum = element.enum;
      wsdlElement.attributeFormDefault = schemaAttributes.attributeFormDefault;
      wsdlElement.elementFormDefault = schemaAttributes.elementFormDefault;
      wsdlElement.nsPrefix = schemaAttributes.nsPrefix;
      if (wsdlElement.type === ERROR_ELEMENT_IDENTIFIER) {
        wsdlElement.missingReference = this.getMissingReferenceName(element.complexName);
      }

      this.getChildren(element, wsdlElement, elements, targetNamespace);
      elements.push(wsdlElement);
    });
  }

  /**
   * Returns the attributes a schema gives the elements it declares
   * @param {object} schemaTagInformation the schema tag information
   * @param {boolean} useOwnPrefix whether to fall back to a prefix the schema tag itself declares
   * @returns {object} {attributeFormDefault, elementFormDefault, nsPrefix, targetNamespace}
   */
  getSchemaAttributes(schemaTagInformation, useOwnPrefix = false) {
    const scTag = schemaTagInformation.foundSchemaTag,
      targetNamespace = schemaTagInformation.targetNamespace,
      declarationPrefix = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER + 'xmlns:',
      // A schema from an imported file declares its own prefixes, which the WSDL root may not.
      ownDeclaration = Object.keys(scTag || {}).find((key) => {
        return key.startsWith(declarationPrefix) && scTag[key] === targetNamespace;
      });
    return {
      attributeFormDefault: _.toLower(_.get(scTag, PARSER_ATTRIBUTE_NAME_PLACE_HOLDER +
        'attributeFormDefault')) === 'qualified',
      elementFormDefault: _.toLower(_.get(scTag, PARSER_ATTRIBUTE_NAME_PLACE_HOLDER +
        'elementFormDefault')) === 'qualified',
      nsPrefix: this.getNamespacePrefix(schemaTagInformation.tnsNamespace, targetNamespace) ||
        (useOwnPrefix && ownDeclaration ? ownDeclaration.slice(declarationPrefix.length) : ''),
      targetNamespace
    };
  }

  /**
   * Returns the attributes of the schema that declares a referenced type
   * @param {object} property the json schema property that references the type
   * @returns {object|undefined} the schema attributes, or undefined when the reference names no schema
   */
  getSchemaAttributesOfReference(property) {
    const reference = property && (property.$ref || (property.properties && property.properties.fullName)),
      match = typeof reference === 'string' && (/^schema_(\d+)\.json/).exec(reference);
    return match && this.schemaAttributesByIndex ? this.schemaAttributesByIndex[Number(match[1])] : undefined;
  }

  /**
   * Provides mathcing namespace prefix for given URL
   *
   * @param {Array} namespaces - Namespaces defined for current schema
   * @param {String} namespaceUrl - Namespace URL
   * @returns {String} Namespace prefix matching with current namespace URL
   */
  getNamespacePrefix (namespaces, namespaceUrl) {
    let nsPrefix = '';

    _.forEach(namespaces, (ns) => {
      if (_.get(ns, 'url') === namespaceUrl) {
        (_.has(ns, 'key') && typeof ns.key === 'string') && (nsPrefix = ns.key);
        return true;
      }
    });

    return nsPrefix;
  }

  /**
   * Removes the schema id found in duplicated elements
   * @param {string} elementName the name of the WSDLElement
   * @returns {string} returns the name without the schema id
   */
  removeSchemaIDFromName(elementName) {
    return getLastSegmentURL(elementName);
  }

  /**
   * Process the wsdl simple or complex types into WSDLObject elements
   * always returns an array
   * @param {Array} origin the elements from the schema to traverse
   * @param {object} targetNamespace the found namespace in wsdl
   * @param {string} typeElements the elements to fill in
   * @param {object} schemaAttributes schema attributes corresponding to current elements
   * @returns {undefined} returns nothing
   */
  processComplexOrSimpleTypesToElement(origin, targetNamespace, typeElements, schemaAttributes = {}) {
    let sorted = sortElementsAccordingToDependencies(origin);
    sorted.forEach((element) => {
      let wsdlElement = new Element();
      wsdlElement.namespace = targetNamespace;
      wsdlElement.name = element.name;
      wsdlElement.type = this.getTypeOfElement(element);
      wsdlElement.isElement = false;
      wsdlElement.isComplex = wsdlElement.type === 'complex';
      wsdlElement.minOccurs = this.getMinOccursOfElement(element, wsdlElement.name);
      wsdlElement.maxOccurs = this.getMaxOccursOfElement(element, wsdlElement.name);
      wsdlElement.minimum = element.minimum;
      wsdlElement.maximum = element.maximum;
      wsdlElement.contentEncoding = element.contentEncoding;
      wsdlElement.maxLength = element.maxLength;
      wsdlElement.minLength = element.minLength;
      wsdlElement.pattern = element.pattern;
      wsdlElement.enum = element.enum;
      wsdlElement.attributeFormDefault = schemaAttributes.attributeFormDefault;
      wsdlElement.elementFormDefault = schemaAttributes.elementFormDefault;
      wsdlElement.nsPrefix = schemaAttributes.nsPrefix;

      this.getChildren(element, wsdlElement, typeElements, targetNamespace);
      typeElements.push(wsdlElement);
    });
  }

  /**
   * Find the objects from definitions
   * receives the names and find them in definitions
   * always returns an array
   * @param {object} parsedSchema the parsed schema element from a WSDL File
   * @param {object} typesFromWSDL the list to filter could be simple types complex or elements
   * @param {object} definitionsNames the found names in definitions
   * @param {string} parserPlaceholder the parser placeholder
   * @param {number} currentSchemaIndex the current schema index we are processing
   * @returns {Array} definitionsElements the objects from definitions
   */
  getTypesFromDefinitions(parsedSchema, typesFromWSDL, definitionsNames, parserPlaceholder,
    currentSchemaIndex) {
    let namesFromWSDL = [],
      definitionsElements,
      allNames = [],
      found = this.getTypesFromDefinitionsBySchemaAndName(parsedSchema, typesFromWSDL, definitionsNames,
        parserPlaceholder, currentSchemaIndex);
    if (found.length === 0) {
      namesFromWSDL = typesFromWSDL.map((type) => {
        return getXMLAttributeByName(type, parserPlaceholder, ATTRIBUTE_NAME);
      });
      allNames = namesFromWSDL;
    }
    else {
      typesFromWSDL.forEach((type) => {
        let localName = getXMLAttributeByName(type, parserPlaceholder, ATTRIBUTE_NAME),
          prevFound = found.find((foundElements) => {
            return foundElements.name === 'schema_' + currentSchemaIndex + '.json/' + localName;
          });
        if (!prevFound) {
          namesFromWSDL.push(localName);
        }

      });
      allNames = namesFromWSDL;
    }
    definitionsElements = definitionsNames.filter((definitionName) => {
      return allNames.includes(definitionName);
    }).map((definitionName) => {
      return {
        ...parsedSchema.definitions[definitionName],
        name: definitionName,
        fullName: `${parsedSchema.$id}#/definitions/${definitionName}`
      };
    });
    return definitionsElements.concat(found);
  }

  /**
   * Find the objects from definitions using the schema id and name
   * receives the names and find them in definitions
   * always returns an array
   * @param {object} parsedSchema the parsed schema element from a WSDL File
   * @param {object} typesFromWSDL the list to filter could be simple types complex or elements
   * @param {object} definitionsNames the found names in definitions
   * @param {string} parserPlaceholder the parser placeholder
   * @param {number} currentSchemaIndex the current schema index we are processing
   * @returns {Array} definitionsElements the objects from definitions
   */
  getTypesFromDefinitionsBySchemaAndName(parsedSchema, typesFromWSDL, definitionsNames, parserPlaceholder,
    currentSchemaIndex) {
    let namesFromWSDL,
      definitionsElements,
      allNames = [];
    namesFromWSDL = typesFromWSDL.map((type) => {
      let localName = getXMLAttributeByName(type, parserPlaceholder, ATTRIBUTE_NAME);
      return 'schema_' + currentSchemaIndex + '.json/' + localName;
    });
    allNames = namesFromWSDL;
    definitionsElements = definitionsNames.filter((definitionName) => {
      return allNames.includes(definitionName);
    }).map((definitionName) => {
      return {
        ...parsedSchema.definitions[definitionName],
        name: definitionName,
        fullName: `${parsedSchema.$id}#/definitions/${definitionName}`
      };
    });
    return definitionsElements;
  }

  /**
   * Find the objects from globalAttributes
   * receives the names and find them in globalAttributes
   * always returns an array
   * @param {object} parsedSchema the parsed schema element from a WSDL File
   * @param {object} typesFromWSDL the list to filter could be simple types complex or elements
   * @param {object} globalAttributesNames the found names in globalAttributes
   * @param {string} parserPlaceholder the parser placeholder
   * @param {number} currentSchemaIndex the current schema index we are processing
   * @returns {Array} globalAttributesElements the objects from definitions
   */
  getTypesFromGlobaAttributes(parsedSchema, typesFromWSDL, globalAttributesNames, parserPlaceholder,
    currentSchemaIndex) {
    let namesFromWSDL,
      globalAttributesElements,
      allNames = [];
    namesFromWSDL = typesFromWSDL.map((type) => {
      const localName = getXMLAttributeByName(type, parserPlaceholder, ATTRIBUTE_NAME),
        renamedName = 'schema_' + currentSchemaIndex + '.json/' + localName;
      // An earlier schema's attribute of the same name keeps the local name.
      return globalAttributesNames.includes(renamedName) ? renamedName : localName;
    });
    allNames = namesFromWSDL;
    globalAttributesElements = globalAttributesNames.filter((globalAttributeName) => {
      return allNames.includes(globalAttributeName);
    }).map((globalAttributeName) => {
      return {
        ...parsedSchema.globalAttributes[globalAttributeName],
        name: globalAttributeName,
        fullName: `${parsedSchema.$id}#/globalAttributes/${globalAttributeName}`
      };
    });
    return globalAttributesElements;
  }

  /**
   * Returns the global attributes of the other schemas, which an attribute ref can name. Each is named
   * '<schema id>/<name>', so that only a reference into its own schema finds it.
   * @param {object} parsedSchema the merged json schema
   * @param {Array} ownAttributes the global attributes of the current schema
   * @returns {Array} the other global attributes
   */
  getOtherGlobalAttributes(parsedSchema, ownAttributes) {
    return Object.keys(parsedSchema.globalAttributes || {}).filter((key) => {
      return !ownAttributes.some((attribute) => {
        return attribute.name === key;
      });
    }).map((key) => {
      const schemaId = (this.globalAttributeSchemaIds || {})[key];
      return {
        ...parsedSchema.globalAttributes[key],
        name: schemaId ? schemaId + '/' + getLastSegmentURL(key) : key,
        fullName: `${parsedSchema.$id}#/globalAttributes/${key}`
      };
    });
  }

  /**
   * Find the previous processed elements (simple or complex)
   * receives the names and find them in definitions
   * always returns an array
   * @param {object} parsedSchema the parsed schema element from a WSDL File
   * @param {Array} previousProcessedItems simple or complex types already processed
   * @param {Array} definitionsNames the found names in definitions
   * @returns {Array} definitionsElements the objects from definitions
   */
  getPreviousProcessedDefinitionsFromJsonSchema(parsedSchema, previousProcessedItems, definitionsNames) {
    let definitionsElements,
      namesPreviousProcessed;

    namesPreviousProcessed = previousProcessedItems.map((previous) => {
      return previous.name;
    });
    definitionsElements = definitionsNames.filter((definitionName) => {
      return namesPreviousProcessed.includes(definitionName);
    }).map((definitionName) => {
      return {
        ...parsedSchema.definitions[definitionName],
        name: definitionName,
        fullName: `${parsedSchema.$id}#/definitions/${definitionName}`
      };
    });
    return definitionsElements;
  }

  /**
   * Get the min occurs of an element
   * always returns an array
   * @param {object} schemaElement the parsed schema element from a WSDL File
   * @param {string} fieldName the name of the field to look up
   * @returns {string} the value of the min occurs if there is no value then returns 1
   */
  getMinOccursOfElement(schemaElement, fieldName) {
    if (schemaElement.required) {
      return schemaElement.required.includes(fieldName) ? '1' : '0';
    }
    return '1';
  }

  /**
   * Get the max occurs of an element
   * always returns an array
   * @param {object} schemaElement the parsed schema element from a WSDL File
   * @param {string} fieldName the name of the field to look up
   * @returns {string} the value of the min occurs if there is no value then returns 1
   */
  getMaxOccursOfElement(schemaElement, fieldName) {
    if (schemaElement && fieldName !== '') {
      return '1';
    }
    return '1';
  }

  /**
   * Creates recursively the children nodes of an element
   * Assign children and if a complex type is found then
   * call itself
   * @param {object} rootElement the wsdl element to traverse
   * @param {Element} wsdlElement the string name of the type
   * @param {Array} processedElements the already processed elements
   * @param {string} targetNamespace the target namespace of the element
   * @returns {object} assigns elements to object
   */
  getChildren(rootElement, wsdlElement, processedElements, targetNamespace) {
    let children = [];
    wsdlElement.children = children;
    traverseUtility(rootElement).forEach((property) => {
      if (property) {
        let properties = property.properties;
        if (properties) {
          let keys = Object.keys(properties);
          keys.forEach((key) => {
            if (properties[key]) {
              let hasRef,
                type,
                // Read before the branches below empty the property.
                referencedNamespace = properties[key].complexNamespace,
                oneOfOrAnyOf = Object.keys(properties[key])
                  .find(
                    (key) => {
                      return key === oneOfIdentifier || key === anyOfIdentifier;
                    }
                  );
              if (!properties[key][oneOfOrAnyOf]) {
                oneOfOrAnyOf = undefined;
              }
              if (key.startsWith('@') && properties[key].$ref && this.attributeTypes) {
                this.assignChildAttributeReference(properties, key, wsdlElement, processedElements, property,
                  targetNamespace);
                return;
              }
              const encodedBuiltIn = this.getSoapEncodingBuiltIn(properties[key]);
              if (encodedBuiltIn) {
                children.push(this.getChildScalarType(key, { [key]: encodedBuiltIn }, property, targetNamespace,
                  wsdlElement));
                return;
              }
              if (key === oneOfIdentifier || key === anyOfIdentifier) {
                type += ' ';
              }
              hasRef = properties[key] ? properties[key].$ref : undefined;
              type = oneOfOrAnyOf ? properties[key][oneOfOrAnyOf][0].type : properties[key].type;
              if (this.isScalarType(type, hasRef)) {
                let element = this.getChildScalarType(key, properties, property, targetNamespace, wsdlElement);
                children.push(element);
                wsdlElement.children = children;
              }
              // An attribute has a simple type, so one whose reference does not resolve to a scalar is a string.
              else if (key.startsWith('@') && type !== ERROR_ELEMENT_IDENTIFIER) {
                let element = this.getChildScalarType(key, properties, property, targetNamespace, wsdlElement);
                element.type = isKnownType(element.type) ? element.type : 'string';
                this.qualifyAttributeReference(element, targetNamespace);
                children.push(element);
                wsdlElement.children = children;
              }
              else if (this.isComplexType(properties, key, hasRef)) {
                if (!this.hasCircularRefOneLevel(property.properties[key], rootElement.name ?
                  rootElement.name : rootElement.complexName, this.isSelfReferenceElementLocalNameComparer)) {
                  this.assignChildComplex(properties, key, wsdlElement, processedElements, property,
                    targetNamespace);
                }
                else {
                  property.properties[key] = {};
                }
              }
              this.qualifyElementReference(wsdlElement.children[wsdlElement.children.length - 1], key,
                targetNamespace, referencedNamespace);
            }
          });
        }
      }
    });
  }


  /**
   * Gives the child written for an element ref the local name and namespace of the global element it refers to,
   * with a prefix bound to that namespace, as xsd2jsonschema names it by the ref as written
   * @param {Element} element the child last written
   * @param {string} key the property name of the child, the ref as written for an element ref
   * @param {string} targetNamespace the target namespace of the schema the child is declared in
   * @param {string} referencedNamespace the namespace of the global element the child's content was taken from
   * @returns {undefined} nothing
   */
  qualifyElementReference(element, key, targetNamespace, referencedNamespace) {
    const writtenPrefix = getQNamePrefix(key),
      reference = element && element.name === key && writtenPrefix && this.particleIndex ?
        this.particleIndex.resolveElementRef(targetNamespace, key, referencedNamespace) :
        undefined;
    if (!reference) {
      return;
    }
    if (element.type === ERROR_ELEMENT_IDENTIFIER && !element.missingReference) {
      element.missingReference = key;
    }
    element.name = reference.local;
    element.namespace = reference.namespace;
    // Global element declarations are always qualified, whatever the form of the referencing schema.
    element.elementFormDefault = true;
    element.nsPrefix = this.getReferencePrefix(reference.namespace, writtenPrefix);
    element.children = this.getChildrenWithPrefix(element.children, reference.namespace, element.nsPrefix,
      new Map());
  }

  /**
   * Returns the fields of a referenced element with the prefix of the ref where they have none. A schema
   * whose namespace the WSDL root does not declare builds its fields unprefixed, which is right under a message
   * root written with a default namespace but puts them in no namespace under a ref.
   * @param {Array} children the fields, shared with the referenced element and with other refs to it
   * @param {string} namespace the namespace of the referenced element
   * @param {string} prefix the prefix of the ref
   * @param {Map} copies each field already copied, by the field
   * @returns {Array} the fields, copied where they take the prefix
   */
  getChildrenWithPrefix(children, namespace, prefix, copies) {
    if (!Array.isArray(children)) {
      return children;
    }
    return children.map((child) => {
      if (!child || child.nsPrefix || child.namespace !== namespace) {
        return child;
      }
      if (!copies.has(child)) {
        const copy = Object.assign(new Element(), child, { nsPrefix: prefix });
        copies.set(child, copy);
        copy.children = this.getChildrenWithPrefix(child.children, namespace, prefix, copies);
      }
      return copies.get(child);
    });
  }

  /**
   * Returns the json schema of the XSD built-in a forward reference to a SOAP 1.1 encoding type stands for, e.g.
   * soapenc:string. The encoding schema is never given, and it derives these types from the built-ins.
   * @param {object} property the json schema property
   * @returns {object} the built-in's json schema, undefined for any other property
   */
  getSoapEncodingBuiltIn(property) {
    const match = property && !property.properties && typeof property.$ref === 'string' ?
        (/^FORWARD_REFERENCE#\/to\/(.*)\/([^/]+)$/).exec(property.$ref) : null,
      local = match ? getQNameLocal(match[2]) : undefined,
      builtIn = SOAP_ENCODING_BUILT_IN_ALIASES[local] || local;
    if (!match || match[1] !== SOAP_ENCODING_NAMESPACE || !XSD_BUILT_IN_TYPES.has(builtIn)) {
      return undefined;
    }
    return getBuiltInSchema(builtIn);
  }

  /**
   * Returns the type QName of a forward reference to a type no schema of the WSDL declares. Complex types keep
   * their references, so unlike elements they meet one only while they are built.
   * @param {object} property the json schema property
   * @returns {string} the QName as written, undefined for any other property
   */
  getMissingForwardReference(property) {
    const match = property && !property.properties && typeof property.$ref === 'string' ?
        (/^FORWARD_REFERENCE#\/to\/(.*)\/([^/]+)$/).exec(property.$ref) : null,
      namespace = match ? match[1] : undefined,
      local = match ? getQNameLocal(match[2]) : undefined;
    // A type of a schema without targetNamespace is found from any namespace, as a chameleon include is.
    // The SOAP encoding schema is referenced by namespace only, so its types (Array, Struct, ...) are not missing.
    if (!match || [XSD_NAMESPACE_URL, SOAP_ENCODING_NAMESPACE].includes(namespace) ||
      this.declaredTypes.has(namespace + '|' + local) ||
      this.declaredTypes.has('|' + local)) {
      return undefined;
    }
    return match[2];
  }

  /**
   * Gives an attribute named by a reference the namespace of the prefix it is written with, so that the message
   * declares that prefix
   * @param {Element} attribute the attribute, named '@prefix:local'
   * @param {string} targetNamespace the target namespace of the schema the reference is written in
   * @returns {undefined} nothing
   */
  qualifyAttributeReference(attribute, targetNamespace) {
    const prefix = getQNamePrefix(String(attribute.name).slice(1)),
      namespace = (this.schemaDeclarations.get(targetNamespace) || {})[prefix];
    if (prefix && prefix !== XML_PREFIX && namespace) {
      attribute.nsPrefix = prefix;
      attribute.namespace = namespace;
    }
  }

  /**
   * Returns the prefix an element ref is written with: the one the WSDL root binds to its namespace, else the
   * one written on the ref, else a new one. The prefixes are declared on the message root, so a prefix never
   * stands for two namespaces.
   * @param {string} namespace the namespace of the referenced element
   * @param {string} writtenPrefix the prefix written on the ref
   * @returns {string} the prefix
   */
  getReferencePrefix(namespace, writtenPrefix) {
    const rootNamespaces = this.particleIndex.wsdlNamespaces.filter((ns) => {
        return !ns.isDefault && ns.key !== ATTRIBUTE_TARGET_NAMESPACE;
      }),
      rootPrefix = this.getNamespacePrefix(rootNamespaces, namespace),
      isTaken = (prefix) => {
        return rootNamespaces.some((ns) => { return ns.key === prefix; }) ||
          (this.schemaAttributesByIndex || []).some((schema) => {
            return schema.nsPrefix === prefix && schema.targetNamespace !== namespace;
          }) ||
          [...this.referencePrefixes].some(([usedNamespace, usedPrefix]) => {
            return usedPrefix === prefix && usedNamespace !== namespace;
          });
      };
    if (rootPrefix) {
      return rootPrefix;
    }
    if (!this.referencePrefixes.has(namespace)) {
      let prefix = writtenPrefix;
      for (let suffix = 1; isTaken(prefix); suffix++) {
        prefix = 'ns' + suffix;
      }
      this.referencePrefixes.set(namespace, prefix);
    }
    return this.referencePrefixes.get(namespace);
  }

  /**
   * identifies if the element is scalar e.g. integer string and so on
   * according to its type if has a named reference and if it is a known type
   * @param {string} type type to find
   * @param {string} hasRef if the element has a named reference
   * @returns {boolean} true if found it as scalar
   */
  isScalarType(type, hasRef) {
    return type !== 'object' && !hasRef && isKnownType(type);
  }

  /**
   * identifies if the element is complex e.g. simple types complex types and elements
   * of the wsdl.
   * according to its type if has a named reference
   * @param {object} properties object properties of the json schema
   * @param {key} key the property field to check
   * @param {string} hasRef if the element has a named reference
   * @returns {boolean} true if found it as complex
   */
  isComplexType(properties, key, hasRef) {
    return properties[key].type === 'object' || hasRef || properties[key].properties;
  }

  /**
   * Creates the attribute of a complex type that refers to a simple type or global attribute: a scalar of that
   * type, or the placeholder of a reference that does not resolve. The property is resolved on a copy, as the
   * elements are built from the same json schema later.
   * @param {object} properties object properties of the json schema
   * @param {string} key the attribute key, '@name'
   * @param {Element} wsdlElement the parent element
   * @param {Array} processedElements preprocessed elements
   * @param {object} property the json schema object holding the properties
   * @param {string} targetNamespace the target namespace of the element
   * @returns {undefined} nothing, the attribute is added to the parent's children
   */
  assignChildAttributeReference(properties, key, wsdlElement, processedElements, property, targetNamespace) {
    const resolved = { [key]: { ...properties[key] } };
    this.processSimpleTypeSchema(resolved[key].$ref, this.attributeTypes, resolved[key], [], [], [], '');
    if (resolved[key].type === ERROR_ELEMENT_IDENTIFIER) {
      this.assignChildComplex(resolved, key, wsdlElement, processedElements, property, targetNamespace);
      this.qualifyAttributeReference(wsdlElement.children[wsdlElement.children.length - 1], targetNamespace);
      return;
    }
    let attribute = this.getChildScalarType(key, resolved, property, targetNamespace, wsdlElement);
    attribute.type = isKnownType(attribute.type) ? attribute.type : 'string';
    this.qualifyAttributeReference(attribute, targetNamespace);
    wsdlElement.children.push(attribute);
  }

  /**
   * creates a wsdl element with its scalar type
   * @param {key} key the property field to check
   * @param {object} properties object properties of the json schema
   * @param {object} property if the element has a named reference
   * @param {string} targetNamespace the target namespace of the element
   * @param {object} parentWsdlElement parent wsdl element
   * @returns {WsdlElement} the created element
   */
  getChildScalarType(key, properties, property, targetNamespace, parentWsdlElement) {
    let element = new Element(),
      propertiesObject = this.getTypeFromScalarType(properties[key]);
    element.name = key;
    element.type = propertiesObject.type;
    element.minimum = propertiesObject.minimum;
    element.maximum = propertiesObject.maximum;
    element.maxLength = propertiesObject.maxLength;
    element.minLength = propertiesObject.minLength;
    element.pattern = propertiesObject.pattern;
    element.contentEncoding = propertiesObject.contentEncoding;
    element.enum = propertiesObject.enum;
    element.isComplex = false;
    element.children = [];
    element.minOccurs = this.getMinOccursOfElement(property, key);
    element.maxOccurs = this.getMaxOccursOfElement(property, key);
    element.namespace = targetNamespace;

    // inherit schema attributes from parent wsdl element
    element.attributeFormDefault = parentWsdlElement.attributeFormDefault;
    element.elementFormDefault = parentWsdlElement.elementFormDefault;
    element.nsPrefix = parentWsdlElement.nsPrefix;

    return element;
  }

  getTypeFromScalarType(propertyObject) {
    if (propertyObject[oneOfIdentifier]) {
      return propertyObject[oneOfIdentifier][0];
    }
    else if (propertyObject[anyOfIdentifier]) {
      return propertyObject[anyOfIdentifier][0];
    }
    return propertyObject;
  }

  /**
   * creates a wsdl element from a wsdl element type
   * @param {key} key the property field to check
   * @param {object} properties object properties of the json schema
   * @param {object} property if the element has a named reference
   * @param {Array} preprocessed preprocessed elements to look for
   * @param {string} targetNamespace the target namespace of the element
   * @param {object} parentWsdlElement parent wsdl element
   * @returns {WsdlElement} the created element
   */
  getChildElement(key, properties, property, preprocessed, targetNamespace, parentWsdlElement) {
    let element = new Element();
    element.name = key;
    element.type = properties[key].complexName;
    element.isComplex = true;
    if (!preprocessed.isComplex && isKnownType(preprocessed.type)) {
      // A reference to a global element of a simple type keeps that element's type and facets.
      SIMPLE_TYPE_FACETS.forEach((facet) => { element[facet] = preprocessed[facet]; });
      element.isComplex = false;
    }
    element.minOccurs = this.getMinOccursOfElement(property, key);
    element.maxOccurs = this.getMaxOccursOfElement(property, key);
    element.namespace = targetNamespace;
    element.children = [];
    element.isElement = true;

    // inherit schema attributes from parent wsdl element
    element.attributeFormDefault = parentWsdlElement.attributeFormDefault;
    element.elementFormDefault = parentWsdlElement.elementFormDefault;
    element.nsPrefix = parentWsdlElement.nsPrefix;

    if (preprocessed.children) {
      element.children = preprocessed.children.concat([]);
    }
    return element;
  }

  /**
   * creates and assigns a wsdl element from a wsdl simple complex or element
   * @param {object} properties object properties of the json schema
   * @param {string} key the property field to check
   * @param {WsdlElement} wsdlElement the parent element
   * @param {object} processedElements preprocessed elements
   * @param {object} property if the element has a named reference
   * @param {string} targetNamespace the target namespace of the element
   * @returns {WsdlElement} the created element
   */
  assignChildComplex(properties, key, wsdlElement, processedElements, property,
    targetNamespace) {
    let element = new Element(),
      missingType = this.getMissingForwardReference(properties[key]);
    if (properties[key].type === ERROR_ELEMENT_IDENTIFIER || missingType) {
      element = createErrorElement(properties[key], key);
      element.missingReference = missingType || this.getMissingReferenceName(properties[key].complexName);
      // The element belongs to the parent's schema even while its type is unresolved.
      element.attributeFormDefault = wsdlElement.attributeFormDefault;
      element.elementFormDefault = wsdlElement.elementFormDefault;
      element.nsPrefix = wsdlElement.nsPrefix;
      element.namespace = targetNamespace;
      element.minOccurs = this.getMinOccursOfElement(property, key);
      element.maxOccurs = this.getMaxOccursOfElement(property, key);
      wsdlElement.children.push(element);
    }
    else {
      let preprocessed = this.findIfPreviousProcessedElement(processedElements, properties, key);
      if (!preprocessed) {
        element.name = key;
        element.type = this.getComplexElementType(properties[key]);
        element.isComplex = true;
        element.minOccurs = this.getMinOccursOfElement(property, key);
        element.maxOccurs = this.getMaxOccursOfElement(property, key);

        // inherit schema attributes from parent wsdl element
        element.attributeFormDefault = wsdlElement.attributeFormDefault;
        element.elementFormDefault = wsdlElement.elementFormDefault;
        element.nsPrefix = wsdlElement.nsPrefix;

        wsdlElement.children.push(element);
        if (property.properties[key].properties) {
          // The element keeps its own schema's prefix; the fields of its type belong to the type's schema.
          const ownAttributes = {
              attributeFormDefault: element.attributeFormDefault,
              elementFormDefault: element.elementFormDefault,
              nsPrefix: element.nsPrefix
            },
            referencedSchema = this.getSchemaAttributesOfReference(properties[key]),
            typeSchema = referencedSchema && referencedSchema.targetNamespace !== targetNamespace ?
              referencedSchema :
              undefined;
          if (typeSchema) {
            element.attributeFormDefault = typeSchema.attributeFormDefault;
            element.elementFormDefault = typeSchema.elementFormDefault;
            element.nsPrefix = typeSchema.nsPrefix;
          }
          this.getChildren(property.properties[key], element, processedElements,
            typeSchema ? typeSchema.targetNamespace : targetNamespace);
          Object.assign(element, ownAttributes);
          property.properties[key] = {};
        }
      }
      else if (preprocessed.isElement) {
        element = this.getChildElement(key, properties, property, preprocessed,
          targetNamespace, wsdlElement);
        wsdlElement.children.push(element);
        property.properties[key] = {};
      }
      else {
        // The processed type carries the type's name and schema form, which are not the field's.
        wsdlElement.children.push(preprocessed.name === key ? preprocessed : {
          ...preprocessed,
          name: key,
          minOccurs: this.getMinOccursOfElement(property, key),
          maxOccurs: this.getMaxOccursOfElement(property, key),
          namespace: targetNamespace,
          attributeFormDefault: wsdlElement.attributeFormDefault,
          elementFormDefault: wsdlElement.elementFormDefault,
          nsPrefix: wsdlElement.nsPrefix
        });
      }
    }
  }

  getComplexElementType(element) {
    if (element.complexName) {
      return element.complexName;
    }
    else if (element.$ref) {
      let typeFromReference = element.$ref.split('/').reverse()[0];
      return typeFromReference.includes(XML_NAMESPACE_SEPARATOR) ?
        typeFromReference.split(XML_NAMESPACE_SEPARATOR).reverse()[0] :
        typeFromReference;
    }
  }

  /**
   * Finds an element if this was previously processed
   * @param {Array} preProcessedElements the elements that are
   * already processed
   * @param {string} properties schema properties
   * @param {string} key the elements name
   * @returns {element} assigns elements to object
   */
  findIfPreviousProcessedElement(preProcessedElements, properties, key) {
    let name;
    if (properties[key].complexName) {
      name = properties[key].complexName;
    }
    else if (properties[key].$ref) {
      name = properties[key].$ref.replace(DEFINITIONS_FILTER, '');
    }
    else {
      name = properties[key].name;
    }
    if (!preProcessedElements) {
      return;
    }
    const namespace = properties[key].complexNamespace,
      element = (namespace !== undefined ? preProcessedElements.find((current) => {
        return current.name === name && current.namespace === namespace;
      }) : undefined) || preProcessedElements.find((current) => {
        return current.name === name;
      });
    return element;
  }

  /**
   * Gets the type of the element if not found then
   * is treated as complex
   * @param {element} element the string name of the type
   * @returns {string} assigns elements to object
   */
  getTypeOfElement(element) {
    return element.type === 'object' ? 'complex' : element.type;
  }

  /**
   * Get the complex types from the schema
   * always returns an array
   * @param {object} schemaTag the binding operation object
   * @param {string} schemaPrefix the schema namespace prefix
   * @returns {[object]} complex types from the wsdl
   */
  getComplexTypesFromSchema(schemaTag, schemaPrefix) {
    return getArrayFrom(schemaTag[schemaPrefix + COMPLEX_TYPE_TAG]);
  }

  /**
   * Get the group types from the schema
   * always returns an array
   * @param {object} schemaTag the binding operation object
   * @param {string} schemaPrefix the schema namespace prefix
   * @returns {[object]} group types from the wsdl
   */
  getGroupsFromSchema(schemaTag, schemaPrefix) {
    return getArrayFrom(schemaTag[schemaPrefix + GROUP_TAG]);
  }

  /**
   * Get the attribute types from the schema
   * always returns an array
   * @param {object} schemaTag the binding operation object
   * @param {string} schemaPrefix the schema namespace prefix
   * @returns {[object]} attribute types from the wsdl
   */
  getGlobalAttributesFromSchema(schemaTag, schemaPrefix) {
    return getArrayFrom(schemaTag[schemaPrefix + ATTRIBUTE_TYPE_TAG]);
  }

  /**
   * Get the simple types from the schema
   * always returns an array
   * @param {object} schemaTag the binding operation object
   * @param {string} schemaPrefix the schema namespace prefix
   * @returns {[object]} simple types from the wsdl
   */
  getSimpleTypesFromSchema(schemaTag, schemaPrefix) {
    return getArrayFrom(schemaTag[schemaPrefix + SIMPLE_TYPE_TAG]);
  }

  /**
   * Get the simple types from the schema
   * always returns an array
   * @param {object} schemaTag the binding operation object
   * @param {string} schemaPrefix the schema namespace prefix
   * @returns {[object]} simple types from the wsdl
   */
  getElementsFromSchema(schemaTag, schemaPrefix) {
    return getArrayFrom(schemaTag[schemaPrefix + 'element']);
  }


  /**
   * Get the types of the document
   * always returns an array
   * @param {object} parsedXml the binding operation object
   * @param {string} principalPrefix the principal prefix of document
   * @param {string} wsdlRoot the root depending on version
   * @returns {[object]} the information of the types
   */
  getTypes(parsedXml, principalPrefix, wsdlRoot) {
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    try {
      const definitions = parsedXml[principalPrefix + wsdlRoot],
        types = getArrayFrom(definitions[principalPrefix + TYPES_TAG]);
      if (Array.isArray(types)) {
        return types;
      }
      return [];
    }
    catch (error) {
      throw new WsdlError('Cannot get types from object');
    }
  }

  /* eslint-disable no-invalid-this */
  /**
   * Traverse the element identifies if a property is a complex type
   * if it is a complex type then obtain the complex type and
   * assign it as a son then call again itself
   * @param {object} rootElement the element of the wsdl
   * @param {Array} complexTypes the identified complex types of the wsdl
   * @param {Array} simpleTypes the identified simple types of the wsdl
   * @param {Array} elements preprocessed elements
   * @param {Array} lookedReferences preprocessed references in the same root
   * @param {boolean} cleanReferences whether to clean the already visited references array when the root has
   * been traversed
   * @returns {[Element]} the information of the types
   */
  searchAndAssignComplex(rootElement, complexTypes, simpleTypes, elements,
    lookedReferences, cleanReferences) {
    let that = this;
    traverseUtility(rootElement).forEach(function (property) {
      if (property) {
        let hasReferenceTypeKey,
          oneOfOrAnyOf;
        oneOfOrAnyOf = Object.keys(property)
          .find(
            (key) => {
              return key === oneOfIdentifier || key === anyOfIdentifier;
            }
          );
        if (oneOfOrAnyOf && property[oneOfOrAnyOf]) {
          that.handleOneOfAnyOf(oneOfOrAnyOf, property);
        }
        hasReferenceTypeKey = Object.keys(property)
          .find(
            (key) => {
              return key === '$ref' && property[key] !== undefined;
            }
          );
        if (hasReferenceTypeKey && property.$ref !== null) {
          that.processReferenceTypeOfSchema(property, hasReferenceTypeKey, complexTypes,
            simpleTypes, elements, this, lookedReferences);
          if (cleanReferences) {
            lookedReferences = [];
          }

        }
      }
    });
  }

  /**
   * If oneOf or anyOf is present take the first element
   * simple type complex tye or element
   * @param {string} oneOfOrAnyOf the property name
   * @param {object} currentSchemaProperty the jsonSchema property
   * @returns {undefined} nothing
   */
  handleOneOfAnyOf(oneOfOrAnyOf, currentSchemaProperty) {
    let complexProperty = currentSchemaProperty[oneOfOrAnyOf][0].properties;
    if (this.handleChoiceAnyOf(complexProperty, currentSchemaProperty, oneOfOrAnyOf)) {
      return;
    }
    else if (currentSchemaProperty[oneOfOrAnyOf][0].$ref) {
      currentSchemaProperty.$ref = currentSchemaProperty[oneOfOrAnyOf][0].$ref;
      currentSchemaProperty[oneOfOrAnyOf] = undefined;
    }
    else if (complexProperty) {
      let firstChoice = currentSchemaProperty[oneOfOrAnyOf][0];
      currentSchemaProperty[oneOfOrAnyOf] = [firstChoice];
    }
    else {
      currentSchemaProperty.type = currentSchemaProperty[oneOfOrAnyOf][0].type;
      currentSchemaProperty.minLength = currentSchemaProperty[oneOfOrAnyOf][0].minLength;
      currentSchemaProperty.maxLength = currentSchemaProperty[oneOfOrAnyOf][0].maxLength;
      currentSchemaProperty.maximum = currentSchemaProperty[oneOfOrAnyOf][0].maximum;
      currentSchemaProperty.minimum = currentSchemaProperty[oneOfOrAnyOf][0].minimum;
      currentSchemaProperty.pattern = currentSchemaProperty[oneOfOrAnyOf][0].pattern;
      currentSchemaProperty.$ref = undefined;
    }

  }

  handleChoiceAnyOf(complexProperty, currentSchemaProperty, oneOfOrAnyOf) {
    if (complexProperty || currentSchemaProperty[oneOfOrAnyOf][0].$ref) {
      return false;
    }
    if (!currentSchemaProperty[oneOfOrAnyOf] || !currentSchemaProperty[oneOfOrAnyOf][0] ||
      !currentSchemaProperty[oneOfOrAnyOf][0].anyOf) {
      return false;
    }
    currentSchemaProperty[oneOfOrAnyOf] = undefined;
    return true;
  }

  /**
   * Process the schema element if has a reference could be to a
   * simple type complex tye or element
   * @param {object} property the schema object that we are traversing
   * @param {string} hasReferenceTypeKey the property key that indicates a reference
   * @param {Array} complexTypes the identified complex types of the wsdl
   * @param {Array} simpleTypes the identified simple types of the wsdl
   * @param {Array} elements preprocessed elements
   * @param {object} contextTraverse context of the traverse utility
   * @param {Array} lookedReferences preprocessed references in the same root
   * @returns {[Element]} the information of the types
   */
  processReferenceTypeOfSchema(property, hasReferenceTypeKey, complexTypes, simpleTypes, elements,
    contextTraverse, lookedReferences) {
    let complexType = '',
      elementType = '',
      type = property[hasReferenceTypeKey],
      parentName = '',
      path;
    if (contextTraverse && !contextTraverse.isRoot && contextTraverse.parent && contextTraverse.parent.parent &&
      contextTraverse.parent.parent.node) {
      parentName = contextTraverse.parent.parent.node.name;
    }

    if (lookedReferences.length === 0) {
      path = parentName;
    }
    else {
      let parentInList = lookedReferences.reverse().find(((reference) => {
        return parentName === reference.element;
      }));
      if (parentInList) {
        path = parentInList.path + parentInList.element;
      }
      else {
        path = '';
      }
    }

    complexType = this.getComplexTypeByName(type, complexTypes);
    if (complexType) {
      this.processComplexTypeSchema(property, complexType, type, lookedReferences, path,
        complexTypes, simpleTypes, elements);
    }
    else {
      elementType = this.getElementTypeByName(type, elements);
      if (elementType) {
        this.processElementTypeSchema(property, elementType, type, lookedReferences, path,
          complexTypes, simpleTypes, elements);
      }
      else {
        this.processSimpleTypeSchema(type, simpleTypes, property, complexTypes, elements,
          lookedReferences, path);
      }
    }
  }

  /**
   * Identifies if an element has a reference to itself to avoid infinite loop
   * @param {object} elementProperties the properties of the root parent
   * @param {string} complexTypeName the name of the type
   * @param {array} lookedReferences references already processed
   * @param {Function} comparer the function to compare if its a self reference
   * @param {string} elementName the name of the element to search for
   * @param {string} path the path of the element to search for
   * @returns {Boolean} true if the element has a reference to itself otherwise false
   */
  isLoopReferenceElement(elementProperties, complexTypeName, lookedReferences, comparer,
    elementName, path) {
    let isSelfReference = false,
      isElementTraversedAlready = false;

    if (lookedReferences) {
      /**
       * For any already looped element, if path is same or substring of current path
       * current element would already be have been traversed
       */
      isElementTraversedAlready = _.some(lookedReferences, (ref) => {
        return ref.element === elementName && (path.includes(ref.path) || path === ref.path);
      });
    }

    if (isElementTraversedAlready) {
      return true;
    }

    traverseUtility(elementProperties).forEach((property) => {
      if (property) {
        let hasReferenceTypeKey = Object.keys(property)
          .find(
            (key) => {
              return key === '$ref' && property[key] !== undefined;
            }
          );
        if (comparer(hasReferenceTypeKey, property, complexTypeName)) {
          isSelfReference = true;
        }
      }
    });
    return isSelfReference;
  }

  /**
   * Identifies if an element has a reference to itself to avoid infinite loop
   * @param {object} elementProperties the properties of the root parent
   * @param {string} complexTypeName the name of the type
   * @param {Function} comparer the function to compare if its a self reference
   * @returns {Boolean} true if the element has a reference to itself otherwise false
   */
  hasCircularRefOneLevel(elementProperties, complexTypeName, comparer) {
    let isSelfReference = false;
    Object.keys(elementProperties).forEach((property) => {
      if (property) {
        let hasReferenceTypeKey = Object.keys(property)
          .find(
            (key) => {
              return key === '$ref' && property[key] !== undefined;
            }
          );
        if (comparer(hasReferenceTypeKey, property, complexTypeName)) {
          isSelfReference = true;
        }
      }
    });
    return isSelfReference;
  }

  /**
   * Identifies if an element has a reference to itself to avoid infinite loop
   * @param {object} hasReferenceTypeKey identifies if an element references other element (clx)
   * @param {object} property the current object property
   * @param {string} complexTypeName the complex type name we are looking for
   * @returns {Boolean} true if the element has a reference to itself otherwise false
   */
  isSelfReferenceElementExactNameComparer(hasReferenceTypeKey, property, complexTypeName) {
    return hasReferenceTypeKey && property.$ref !== null && property.$ref === complexTypeName;
  }

  /**
   * Identifies if an element has a reference to itself to avoid infinite loop
   * @param {object} hasReferenceTypeKey identifies if an element references other element (clx)
   * @param {object} property the current object property
   * @param {string} complexTypeName the complex type name we are looking for
   * @returns {Boolean} true if the element has a reference to itself otherwise false
   */
  isSelfReferenceElementLocalNameComparer(hasReferenceTypeKey, property, complexTypeName) {
    if (hasReferenceTypeKey && property.$ref !== null) {
      return getLastSegmentURL(property.$ref) === complexTypeName;
    }
    return false;
  }

  /**
   * reads the complex type and assign the properties directly
   * @param {object} currentTypeObject the traversing object
   * @param {Array} elementType the found element type to copy properties from
   * @param {string} typeName the simple type name too look for
   * @param {Array} lookedReferences preprocessed references in the same root
   * @param {string} path the path of the current element
   * @param {Array} complexTypes the identified simple types of the wsdl
   * @param {array} simpleTypes the simple types from the wsdl
   * @param {Array} elements preprocessed elements
   * @returns {undefined} nothing
   */
  processElementTypeSchema(currentTypeObject, elementType, typeName, lookedReferences,
    path, complexTypes, simpleTypes, elements) {
    currentTypeObject.properties = {};
    currentTypeObject.properties = getDeepCopyOfObject(elementType);
    currentTypeObject.type = 'complex';
    currentTypeObject.complexName = elementType.name;
    // Global elements of other schemas can share the name.
    currentTypeObject.complexNamespace = elementType.namespace;

    if (currentTypeObject.complexName !== currentTypeObject.properties.name &&
      !this.isLoopReferenceElement(currentTypeObject.properties, typeName, lookedReferences,
        this.isSelfReferenceElementExactNameComparer, currentTypeObject.complexName, path)) {
      lookedReferences.push({ element: currentTypeObject.complexName, path: path });
      this.searchAndAssignComplex(currentTypeObject.properties, complexTypes, simpleTypes,
        elements, lookedReferences, false);
    }
  }

  /**
   * reads the complex type and assign the properties directly
   * @param {object} currentTypeObject the traversing object
   * @param {Array} complexType the found complex type to copy properties from
   * @param {string} typeName the simple type name too look for
   * @param {Array} lookedReferences preprocessed references in the same root
   * @param {string} path the path of the current element
   * @param {Array} complexTypes the identified simple types of the wsdl
   * @param {array} simpleTypes the simple types from the wsdl
   * @param {Array} elements preprocessed elements
   * @returns {undefined} nothing
   */
  processComplexTypeSchema(currentTypeObject, complexType, typeName, lookedReferences, path, complexTypes,
    simpleTypes, elements) {
    currentTypeObject.properties = {};
    currentTypeObject.properties = getDeepCopyOfObject(complexType);
    currentTypeObject.type = 'complex';
    currentTypeObject.complexName = complexType.name;

    if (currentTypeObject.name !== currentTypeObject.properties.name &&
      !this.isLoopReferenceElement(currentTypeObject.properties, typeName, lookedReferences,
        this.isSelfReferenceElementExactNameComparer, currentTypeObject.complexName, path)) {
      lookedReferences.push({ element: currentTypeObject.complexName, path: path });
      this.searchAndAssignComplex(currentTypeObject.properties, complexTypes, simpleTypes,
        elements, lookedReferences, false);
    }
  }

  /**
   * reads the simple type and assign the properties directly
   * @param {string} typeName the simple type name too look for
   * @param {array} simpleTypes the simple types from the wsdl
   * @param {object} traverseObject the traversing object
   * @param {Array} complexTypes the identified simple types of the wsdl
   * @param {Array} elements preprocessed elements
   * @param {Array} lookedReferences preprocessed references in the same root
   * @param {string} path the path of the current element
   * @returns {undefined} nothing
   */
  processSimpleTypeSchema(typeName, simpleTypes, traverseObject, complexTypes, elements,
    lookedReferences, path) {
    let simpleType = this.getSimpleTypeByName(typeName, simpleTypes);
    if (!simpleType) {
      this.processTypeNotFound(typeName, traverseObject);
      return;
    }
    if (simpleType.allOf) {
      this.processSimpleTypeSchema(simpleType.allOf[0].$ref, simpleTypes, traverseObject, lookedReferences);
      if (simpleType.allOf[1]) {
        let definition,
          hasEnumIndex;
        definition = simpleType.allOf[1];
        traverseObject.minLength = definition.minLength !== undefined ? definition.minLength : traverseObject.minLength;
        traverseObject.maxLength = definition.maxLength !== undefined ? definition.maxLength : traverseObject.maxLength;
        traverseObject.maximum = definition.maximum !== undefined ? definition.maximum : traverseObject.maximum;
        traverseObject.minimum = definition.minimum !== undefined ? definition.minimum : traverseObject.minimum;
        traverseObject.pattern = definition.pattern !== undefined ? definition.pattern : traverseObject.pattern;

        hasEnumIndex = simpleType.allOf.findIndex((property) => {
          return property.enum;
        });
        if (hasEnumIndex !== -1) {
          traverseObject.enum = simpleType.allOf[hasEnumIndex].enum;
          traverseObject.$ref = undefined;
        }
      }
    }
    else if (simpleType.enum) {
      traverseObject.type = simpleType.type;
      traverseObject.enum = simpleType.enum;
      traverseObject.$ref = undefined;
    }
    // handling group as simple type
    else if (simpleType.type === 'object') {
      traverseObject.properties = {};
      traverseObject.properties = getDeepCopyOfObject(simpleType);
      traverseObject.type = 'complex';
      traverseObject.complexName = simpleType.name;
      if (!this.isLoopReferenceElement(traverseObject.properties, typeName, lookedReferences,
        this.isSelfReferenceElementExactNameComparer, traverseObject.complexName, path)) {
        lookedReferences.push({ element: traverseObject.complexName, path: path });
        this.searchAndAssignComplex(traverseObject.properties, complexTypes, simpleTypes,
          elements, lookedReferences, false);
      }
    }
    else {
      traverseObject.type = simpleType.type;
      traverseObject.minLength = simpleType.minLength;
      traverseObject.maxLength = simpleType.maxLength;
      traverseObject.maximum = simpleType.maximum;
      traverseObject.minimum = simpleType.minimum;
      traverseObject.pattern = simpleType.pattern;
      traverseObject.$ref = undefined;
    }
  }

  /**
   * Returns the QName of an unresolved type or reference, for the placeholder that replaces it
   * Forward and attribute references keep the QName as written. A definitions reference only names its
   * schema, so the QName is rebuilt with the prefix bound to that schema's namespace.
   * @param {string} typeName the unresolved json schema reference
   * @returns {string} the QName, or undefined when there is no reference
   */
  getMissingReferenceName(typeName) {
    if (typeof typeName !== 'string') {
      return undefined;
    }
    const localName = getLastSegmentURL(typeName),
      definitionsMatch = (/^schema_(\d+)\.json#\/definitions\//).exec(typeName),
      schemaAttributes = definitionsMatch && this.schemaAttributesByIndex ?
        this.schemaAttributesByIndex[Number(definitionsMatch[1])] :
        undefined;
    return schemaAttributes && schemaAttributes.nsPrefix ?
      schemaAttributes.nsPrefix + XML_NAMESPACE_SEPARATOR + localName :
      localName;
  }

  /**
   * If an element was not found search it as a forwarded reference
   * if not found then creates an error element
   * @param {string} typeName the type name too look for
   * @param {object} traverseObject the jsonSchema object
   * @returns {undefined} undefined
   */
  processTypeNotFound(typeName, traverseObject) {
    if (typeName.startsWith('FORWARD_REFERENCE#')) {
      let type = typeName.split('/').reverse()[0];
      if (isKnownType(type)) {
        traverseObject.type = type;
        traverseObject.$ref = null;
        return;
      }
    }
    traverseObject.properties = {};
    traverseObject.type = ERROR_ELEMENT_IDENTIFIER;
    traverseObject.complexName = typeName;
    return;
  }

  /**
   * Get the complex type by name
   * always returns an array
   * @param {string} complexTypeName the complex type name too look for
   * @param {string} complexTypes the identified complex types
   * @returns {object} the found complex type
   */
  getComplexTypeByName(complexTypeName, complexTypes) {
    let complexType,
      complexTypeNameFound,
      tnsNamespacePrefix = `tns${XML_NAMESPACE_SEPARATOR}`;

    if (this.tnsNamespace && typeof this.tnsNamespace.key === 'string') {
      tnsNamespacePrefix = this.tnsNamespace.key + XML_NAMESPACE_SEPARATOR;
    }

    if (complexTypeName.startsWith('FORWARD_REFERENCE#')) {
      complexTypeNameFound = complexTypeName.split('/').reverse()[0];
      complexTypeNameFound = complexTypeNameFound.includes(tnsNamespacePrefix) ?
        complexTypeNameFound.replace(tnsNamespacePrefix, '') : complexTypeNameFound;
    }
    else {
      complexTypeNameFound = getLastSegmentURL(complexTypeName);
    }

    complexType = this.findDefinitionByReference(complexTypeName, complexTypeNameFound, complexTypes);
    return complexType;
  }

  /**
   * Finds the definition a reference names. A reference into a schema takes the candidate named
   * '<schema id>/<name>', the key of a definition whose name an earlier schema already uses, else the one with
   * the local name.
   * @param {string} reference the json schema reference
   * @param {string} localName the name to look for when no candidate is named after the reference's schema
   * @param {Array} candidates the definitions, by name
   * @returns {object} the definition found
   */
  findDefinitionByReference(reference, localName, candidates) {
    const match = (/^(schema_\d+\.json)#\/(?:definitions|globalAttributes)\/(.+)$/).exec(reference),
      schemaName = match ? match[1] + '/' + match[2].split(XML_NAMESPACE_SEPARATOR).pop() : undefined;
    return (schemaName && candidates.find((candidate) => {
      return candidate.name === schemaName;
    })) || candidates.find((candidate) => {
      return candidate.name === localName;
    });
  }

  /**
   * Get the complex type by name
   * always returns an array
   * @param {string} name the complex type name too look for
   * @param {string} elements the preprocessed elements
   * @returns {object} the found complex type
   */
  getElementTypeByName(name, elements) {
    if (!elements) {
      return;
    }
    let elementType,
      typeName = name.replace(DEFINITIONS_FILTER, ''),
      // A reference into another schema names that schema by its index, which tells the element's namespace.
      otherSchema = (/^schema_(\d+)\.json#\/definitions\/([^/]+)$/).exec(name),
      schemaAttributes = otherSchema && this.schemaAttributesByIndex ?
        this.schemaAttributesByIndex[Number(otherSchema[1])] :
        undefined;
    if (schemaAttributes) {
      return elements.find((type) => {
        return type.name === otherSchema[2] && type.namespace === schemaAttributes.targetNamespace;
      });
    }
    elementType = elements.find((type) => {
      return type.name === typeName;
    });
    return elementType;
  }

  /**
   * Get the simple type by name
   * always returns an array
   * @param {string} simpleTypeName the simple type name too look for
   * @param {Array} simpleTypes the identified simple types
   * @returns {object} the found complex type
   */
  getSimpleTypeByName(simpleTypeName, simpleTypes) {
    let simpleType,
      simpleTypeNameToSearch = '',
      tnsNamespacePrefix = `tns${XML_NAMESPACE_SEPARATOR}`;

    if (this.tnsNamespace && typeof this.tnsNamespace.key === 'string') {
      tnsNamespacePrefix = this.tnsNamespace.key + XML_NAMESPACE_SEPARATOR;
    }

    if (simpleTypeName.startsWith('FORWARD_REFERENCE#')) {
      simpleTypeNameToSearch = simpleTypeName.split('/').reverse()[0];
      simpleTypeNameToSearch = simpleTypeNameToSearch.includes(tnsNamespacePrefix) ?
        simpleTypeNameToSearch.replace(tnsNamespacePrefix, '') : simpleTypeNameToSearch;
    }
    else {
      simpleTypeNameToSearch = getLastSegmentURL(simpleTypeName);
    }

    simpleType = this.findDefinitionByReference(simpleTypeName, simpleTypeNameToSearch, simpleTypes);

    if (!simpleType & simpleTypeNameToSearch.includes(XML_NAMESPACE_SEPARATOR)) {
      simpleTypeNameToSearch = simpleTypeNameToSearch.split(XML_NAMESPACE_SEPARATOR).pop();
      simpleType = simpleTypes.find((simpleType) => {
        return simpleType.name === simpleTypeNameToSearch;
      });
    }
    return simpleType;
  }
}

/**
 * Returns the wsdl:message a multi-part or type= message element was built from
 * @param {object} element an element of getElements
 * @returns {object} the parsed message node, undefined for an element of the schemas
 */
function getMessageOfElement(element) {
  return element && typeof element === 'object' ? MESSAGE_OF_ELEMENT.get(element) : undefined;
}

/**
 * Reports the parts of a multi-part or type= message element that do not resolve, once an operation writes them, so
 * that a part no operation writes is not reported
 * @param {object} element an element of getElements
 * @param {Log} log the log, undefined to report nothing
 * @param {Array} partNames the parts written, e.g. the Body parts or the one a soap:header writes; undefined for
 *  every part
 * @param {boolean} isSOAP false for an HTTP binding, whose URL and form parameters leave such parts out
 * @returns {undefined} nothing
 */
function reportUnresolvedParts(element, log, partNames, isSOAP = true) {
  const warnings = element && typeof element === 'object' ? MESSAGE_PART_WARNINGS.get(element) : undefined;
  if (log && warnings) {
    warnings.filter((warning) => {
      return partNames === undefined || partNames.map(String).includes(String(warning.details.part));
    }).forEach((warning) => {
      log.logWarning(warning.code, warning.message + (isSOAP ? PLACEHOLDER_IN_XML : PLACEHOLDER_IN_HTTP),
        warning.details);
    });
  }
}

/**
 * Tells whether an element is the placeholder of a message part that does not resolve
 * @param {object} element the element
 * @returns {boolean} true for such a placeholder
 */
function isUnresolvedPart(element) {
  return Boolean(element) && typeof element === 'object' && UNRESOLVED_PARTS.has(element);
}

module.exports = {
  SchemaBuilderXSD,
  ANONIMOUS,
  getMessageOfElement,
  getMissingComponentPredicate,
  reportUnresolvedParts,
  isUnresolvedPart
};
