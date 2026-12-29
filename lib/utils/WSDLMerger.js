/* eslint-disable no-restricted-modules */
const
  fs = require('fs'),
  CODIFICATION = 'utf8',
  {
    getNodeByName,
    getPrincipalPrefix,
    getWSDLImports,
    wsdlHasImports,
    getAttributeByName,
    getSchemaPrefixFromParsedSchema,
    getNodeByQNameLocalArray,
    IMPORT_TAG,
    SCHEMA_TAG,
    ATTRIBUTE_TYPES,
    TARGET_NAMESPACE_SPEC,
    ATTRIBUTE_NAMESPACE,
    ATTRIBUTE_SCHEMALOCATION,
    getWSDLIncludes
  } = require('../WsdlParserCommon'),
  {
    WSDLParserFactory
  } = require('../WSDLParserFactory'),
  {
    getArrayFrom
  } = require('./objectUtils'),
  {
    getFolderNameFromPath
  } = require('./textUtils'),
  {
    getQNameLocal
  } = require('./XMLParsedUtils'),
  {
    ORDERED_CHILDREN,
    getChildTagOrder
  } = require('../XMLParser'),
  { getCopies } = require('./ParticleIndex'),
  { getComponentPositions } = require('./componentNamespaces'),
  ATTRIBUTE_LOCATION = 'location',
  DOCUMENTATION_TAG = 'documentation',
  REDEFINE_TAG = 'redefine',
  REDEFINABLE_COMPONENTS = ['complexType', 'simpleType', 'group', 'attributeGroup'],
  REDEFINED_BASE_SUFFIX = 'RedefinedBase',
  INCLUDE_TAG = 'include',
  WsdlError = require('../WsdlError'),
  UserError = require('../UserError'),
  {
    MULTIPLE_ROOT_FILES,
    NOT_WSDL_IN_FOLDER,
    WSDL_DIFF_VERSION,
    MISSING_XML_PARSER,
    MISSING_ROOT_FILE,
    MISSING_ROOT_FILE_SEVERAL_SERVICES
  } = require('../constants/messageConstants'),
  {
    COMPLEX_TYPE_TAG,
    GROUP_TAG,
    SIMPLE_TYPE_TAG,
    ATTRIBUTE_ELEMENT
  } = require('../constants/XSDConstants');

var path = require('path'),
  pathBrowserify = require('path-browserify');

class WSDLMerger {

  /**
 * Merge different files to a single WSDL
 * @param {object} input input.data contains the file paths and input.xmlFiles contains the content files
 * @param {object} xmlParser the parser class to parse xml to object or vice versa
 * @returns {string} the single file
 */
  merge(input, xmlParser) {
    let contentFiles = [],
      filesPathArray = input.data,
      files = input.xmlFiles,
      origin = input.origin || '',
      promises = [];

    // use browserified version if the input origin is a browser
    if (origin === 'browser') {
      path = pathBrowserify;
    }

    if (files) {
      filesPathArray.forEach((filePath) => {
        contentFiles.push({
          content: files[path.resolve(filePath.fileName)],
          fileName: filePath.fileName
        });

      });
      return new Promise((resolve, reject) => {
        try {
          let res = this.processMergeFiles(contentFiles, xmlParser);
          resolve(res);
        }
        catch (err) {
          reject(err);
        }
      });
    }

    filesPathArray.forEach((filePath) => {
      promises.push(this.readFileAsync(filePath.fileName, CODIFICATION));
    });
    return Promise.all(promises).then((values) => {
      values.forEach((content, index) => {
        contentFiles.push({ content: content, fileName: filesPathArray[index].fileName });
      });
      return this.processMergeFiles(contentFiles, xmlParser);
    });
  }

  /**
   * Merge different files to a single WSDL
   * @param {Array} filesPathArray the content of the files in string and the name of the files
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {string} origin optional parameter to change origin of the call
   * @returns {string} the single file
   */
  processMergeFiles(filesPathArray, xmlParser, origin = undefined) {
    let parsedSchemas,
      root,
      rootFiles,
      parsedWSDL,
      wsdlVersion,
      parsedXMLs,
      parsedXMLsAndFileNames,
      wsdlParser,
      contentFiles,
      principalPrefix,
      wsdlRoot = '';
    if (!xmlParser) {
      throw new WsdlError(MISSING_XML_PARSER);
    }

    if (origin && origin === 'browser') {
      path = pathBrowserify;
    }

    parsedXMLsAndFileNames = filesPathArray.map((file) => {
      return {
        parsed: xmlParser.safeParseToObject(file.content),
        fileName: file.fileName
      };
    }).filter((tuple) => {
      return tuple.parsed !== '';
    });

    parsedXMLs = parsedXMLsAndFileNames.map((tuple) => {
      return tuple.parsed;
    });


    contentFiles = filesPathArray.map((filePathArray) => {
      return filePathArray.content;
    });

    this.resolveRedefines(parsedXMLsAndFileNames, xmlParser.attributePlaceHolder);
    wsdlVersion = this.getFilesVersion(contentFiles);
    wsdlParser = this.getWSDLParser(wsdlVersion);
    wsdlRoot = wsdlParser.informationService.RootTagName;
    parsedSchemas = this.getParsedSchemasFromAllParsed(parsedXMLs);
    parsedWSDL = this.getParsedWSDLFromAllParsed(parsedXMLs, wsdlRoot);
    rootFiles = this.getRoot(parsedWSDL, wsdlRoot, wsdlParser);
    if (rootFiles && rootFiles.length > 1) {
      throw new UserError(MULTIPLE_ROOT_FILES);
    }
    root = rootFiles[0];
    if (!root) {
      throw new UserError(this.servicesCount > 1 ? MISSING_ROOT_FILE_SEVERAL_SERVICES : MISSING_ROOT_FILE);
    }
    principalPrefix = getPrincipalPrefix(root, wsdlRoot);
    this.mergedDocuments = new Set([root]);
    this.loadedImports = [];
    this.mergedNamespaces = new Map();
    this.resolveImportsFromRootFile(root, parsedWSDL, parsedSchemas, wsdlRoot, xmlParser.attributePlaceHolder,
      wsdlParser, parsedXMLsAndFileNames, root, wsdlRoot, principalPrefix);
    this.keepRepeatedChoiceOrder(root, parsedXMLs, xmlParser.attributePlaceHolder);
    this.componentPositions = getComponentPositions(root, principalPrefix + wsdlRoot, this.mergedNamespaces);
    return xmlParser.parseObjectToXML(root);
  }

  /**
   * Makes the merged text keep the document order of the branches of every repeated choice whose branches have
   * different tags, which the parsed object groups by tag. Samples show the branches of such a choice in turn.
   * @param {object} root the merged root, changed in place
   * @param {Array} parsedXMLs the parsed files the nodes of the root come from
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @returns {undefined} nothing
   */
  keepRepeatedChoiceOrder(root, parsedXMLs, attributePlaceHolder) {
    const pending = [{ key: '', node: root }],
      visited = new Set();
    while (pending.length > 0) {
      const { key, node } = pending.pop(),
        childTags = node && typeof node === 'object' && !Array.isArray(node) ?
          Object.keys(node).filter((childTag) => { return !childTag.startsWith(attributePlaceHolder); }) :
          [];
      if (!node || typeof node !== 'object' || visited.has(node)) {
        continue;
      }
      visited.add(node);
      if (Array.isArray(node)) {
        node.forEach((item) => { pending.push({ key, node: item }); });
        continue;
      }
      childTags.forEach((childTag) => { pending.push({ key: childTag, node: node[childTag] }); });
      if (getQNameLocal(key) === 'choice' && childTags.length > 1 && !childTags.includes('#text') &&
        getCopies(node, attributePlaceHolder) > 1) {
        this.writeChildrenInDocumentOrder(node, childTags, parsedXMLs);
      }
    }
  }

  /**
   * Moves the children of a parsed node into its ORDERED_CHILDREN list, in their order in the parsed file
   * @param {object} node the parsed node, changed in place
   * @param {Array} childTags the tags of its children
   * @param {Array} parsedXMLs the parsed files the node may come from
   * @returns {undefined} nothing
   */
  writeChildrenInDocumentOrder(node, childTags, parsedXMLs) {
    const grouped = childTags.reduce((tags, childTag) => {
        return tags.concat([].concat(node[childTag]).map(() => { return childTag; }));
      }, []),
      positions = {};
    let order;
    for (let index = 0; index < parsedXMLs.length && !order; index++) {
      order = getChildTagOrder(parsedXMLs[index], node);
    }
    if (!order || order.length !== grouped.length || order.join('|') === grouped.join('|')) {
      return;
    }
    node[ORDERED_CHILDREN] = order.map((childTag) => {
      positions[childTag] = (positions[childTag] || 0) + 1;
      return { [childTag]: Array.isArray(node[childTag]) ? node[childTag][positions[childTag] - 1] : node[childTag] };
    });
    childTags.forEach((childTag) => { delete node[childTag]; });
  }

  /**
   * Rewrites every xsd:redefine as an xsd:include, because the schema reader cannot read redefine.
   * The original component is renamed, the redefinition moves into the redefining schema, and its references
   * to itself (the base it extends or restricts, or a group it reuses) point to the renamed original.
   * @param {Array} parsedXMLsAndFileNames the parsed files and names
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @returns {undefined} nothing
   */
  resolveRedefines(parsedXMLsAndFileNames, attributePlaceHolder) {
    const toArray = (value) => { return value === undefined ? [] : (Array.isArray(value) ? value : [value]); },
      nameAttribute = attributePlaceHolder + 'name',
      locationAttribute = attributePlaceHolder + ATTRIBUTE_SCHEMALOCATION,
      renameReferences = (node, name, newName) => {
        if (Array.isArray(node)) {
          node.forEach((child) => { renameReferences(child, name, newName); });
          return;
        }
        if (!node || typeof node !== 'object') {
          return;
        }
        Object.keys(node).forEach((key) => {
          const value = node[key];
          if (['base', 'ref', 'type'].map((attribute) => { return attributePlaceHolder + attribute; }).includes(key) &&
            typeof value === 'string' && getQNameLocal(value.includes(':') ? value : ':' + value) === name) {
            node[key] = value.includes(':') ? value.slice(0, value.indexOf(':') + 1) + newName : newName;
          }
          else if (!key.startsWith(attributePlaceHolder)) {
            renameReferences(value, name, newName);
          }
        });
      };

    parsedXMLsAndFileNames.forEach((tuple) => {
      const { schema, prefix } = this.getSchemaNode(tuple.parsed),
        includes = toArray(schema && schema[prefix + INCLUDE_TAG]);
      if (!schema || !schema[prefix + REDEFINE_TAG]) {
        return;
      }
      toArray(schema[prefix + REDEFINE_TAG]).forEach((redefine) => {
        const location = redefine[locationAttribute],
          target = this.getDocumentByLocation(tuple.parsed, location, parsedXMLsAndFileNames,
            getFolderNameFromPath(tuple.fileName), SCHEMA_TAG),
          { schema: targetSchema, prefix: targetPrefix } = target ? this.getSchemaNode(target.found) : {};
        REDEFINABLE_COMPONENTS.forEach((component) => {
          toArray(redefine[prefix + component]).forEach((redefinition) => {
            const name = redefinition[nameAttribute],
              newName = name + REDEFINED_BASE_SUFFIX,
              original = targetSchema && toArray(targetSchema[targetPrefix + component]).find((candidate) => {
                return candidate[nameAttribute] === name;
              });
            if (original) {
              original[nameAttribute] = newName;
              renameReferences(redefinition, name, newName);
            }
            schema[prefix + component] = toArray(schema[prefix + component]).concat([redefinition]);
          });
        });
        if (location) {
          includes.push({ [locationAttribute]: location });
        }
      });
      delete schema[prefix + REDEFINE_TAG];
      if (includes.length > 0) {
        schema[prefix + INCLUDE_TAG] = includes;
      }
    });
  }

  /**
   * Returns the xsd:schema node of a parsed schema file and the prefix it uses
   * @param {object} parsed the parsed file
   * @returns {object} {schema, prefix}, with schema undefined when the file is not a schema
   */
  getSchemaNode(parsed) {
    const schemaKey = Object.keys(parsed || {}).find((key) => { return getQNameLocal(key) === SCHEMA_TAG; }) ||
        (parsed && parsed[SCHEMA_TAG] !== undefined ? SCHEMA_TAG : undefined),
      schema = schemaKey && parsed[schemaKey];
    return {
      schema: schema && typeof schema === 'object' ? schema : undefined,
      prefix: schemaKey && schemaKey.includes(':') ? schemaKey.slice(0, schemaKey.indexOf(':') + 1) : ''
    };
  }

  /**
   * Gets the root of the files list
   * @param {object} xmlParsedArray the array of parsed xmls
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {object} wsdlParser the WSDL parser according to WSDL version
   * @returns {object} the root
   */
  getRoot(xmlParsedArray, wsdlRoot, wsdlParser) {
    const hasServices = (xmlParsed) => {
        let principalPrefix = getPrincipalPrefix(xmlParsed, wsdlRoot);
        return Boolean(getNodeByName(xmlParsed[principalPrefix + wsdlRoot], principalPrefix,
          wsdlParser.informationService.ConcreteServiceTag));
      },
      root = xmlParsedArray.filter((xmlParsed) => {
        let principalPrefix = getPrincipalPrefix(xmlParsed, wsdlRoot);
        return wsdlHasImports(xmlParsed, principalPrefix, wsdlRoot) && hasServices(xmlParsed);
      }),
      withServices = xmlParsedArray.filter(hasServices);
    this.servicesCount = withServices.length;
    // A WSDL that references nothing is still the root when it is the only one with a service.
    if (root.length === 0 && withServices.length === 1) {
      return withServices;
    }
    // wsdl:service is optional (WSDL 1.1 section 2.1), so without one the root is the only WSDL no other one imports.
    if (root.length === 0 && withServices.length === 0) {
      const notImported = xmlParsedArray.filter((xmlParsed) => {
        const targetNamespace = getAttributeByName(xmlParsed[getPrincipalPrefix(xmlParsed, wsdlRoot) + wsdlRoot],
          TARGET_NAMESPACE_SPEC);
        return !xmlParsedArray.some((other) => {
          return other !== xmlParsed && getWSDLImports(other, getPrincipalPrefix(other, wsdlRoot), wsdlRoot)
            .some((wsdlImport) => {
              return getAttributeByName(wsdlImport, ATTRIBUTE_NAMESPACE) === targetNamespace;
            });
        });
      });
      return notImported.length === 1 ? notImported : [];
    }
    return root;
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} parentXML the identified parent
   * @param {object} parsedXMLs the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} targetNamespace the target namespace to find
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {string} principalPrefix the wsdl principal prefix
   * @returns {object} the root
   */
  getParsedWSDLOrSchemaByTargetNamespace(parentXML, parsedXMLs, parsedSchemas, targetNamespace, wsdlRoot,
    principalPrefix) {
    let filterParentProperty = '',
      schemaPrefix = '',
      type = 'wsdl',
      targetNamespaceFound,
      allEllements = parsedXMLs.concat(parsedSchemas).filter((xmlParsed) => {
        return xmlParsed !== parentXML;
      }),
      found = allEllements.find((parsedXML) => {
        if (parsedXML[principalPrefix + wsdlRoot]) {
          filterParentProperty = principalPrefix + wsdlRoot;
          if (wsdlRoot === SCHEMA_TAG) {
            schemaPrefix = getSchemaPrefixFromParsedSchema(parsedXML);
            type = SCHEMA_TAG;
          }
        }
        else {
          schemaPrefix = getSchemaPrefixFromParsedSchema(parsedXML);
          if (parsedXML[schemaPrefix + SCHEMA_TAG]) {
            filterParentProperty = schemaPrefix + SCHEMA_TAG;
            type = SCHEMA_TAG;
          }
        }
        if (filterParentProperty !== '') {
          targetNamespaceFound = getAttributeByName(parsedXML[filterParentProperty], TARGET_NAMESPACE_SPEC);
          if (targetNamespaceFound === targetNamespace) {
            return true;
          }
        }
      });
    return { found, schemaPrefix, type };
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} parentXML the identified parent
   * @param {object} parsedWSDL the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} schemaLocation the schema location to find
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {string} principalPrefix the wsdl principal prefix
   * @param {Array} parsedXMLsAndFileNames array of content files and files names
   * @param {string} parentFolder the parents folder path
   * @returns {object} the root
   */
  getParsedWSDLOrSchemaBySchemaLocation(parentXML, parsedWSDL, parsedSchemas, schemaLocation, wsdlRoot,
    principalPrefix, parsedXMLsAndFileNames, parentFolder) {
    let schemaPrefix = '',
      found,
      allEllements = parsedWSDL.concat(parsedSchemas).filter((xmlParsed) => {
        return xmlParsed !== parentXML;
      });
    parsedXMLsAndFileNames.forEach((tuple) => {
      let absolutePath = path.resolve(parentFolder, schemaLocation);
      if (absolutePath === tuple.fileName || tuple.fileName === schemaLocation) {
        if (!tuple.parsed[principalPrefix + wsdlRoot]) {
          schemaPrefix = getSchemaPrefixFromParsedSchema(tuple.parsed);
        }
        found = allEllements.find((parsedXML) => {
          return parsedXML === tuple.parsed;
        });
      }
    });

    if (!found) {
      parsedXMLsAndFileNames.forEach((tuple) => {
        if (tuple.fileName === schemaLocation) {
          if (!tuple.parsed[principalPrefix + wsdlRoot]) {
            schemaPrefix = getSchemaPrefixFromParsedSchema(tuple.parsed);
          }
          found = allEllements.find((parsedXML) => {
            return parsedXML === tuple.parsed;
          });
        }
      });
    }
    return { found, schemaPrefix };
  }


  /**
   * Finds the file a reference points to by its location, relative to the file that makes the reference
   * @param {object} processingRoot the parsed file that makes the reference
   * @param {string} location the location or schemaLocation of the reference
   * @param {Array} parsedXMLsAndFileNames array of content files and files names
   * @param {string} parentFolder the folder of the file that makes the reference
   * @param {string} wsdlRoot the wsdl root according to the version
   * @returns {object|undefined} {found, schemaPrefix, type} or undefined when no file matches
   */
  getDocumentByLocation(processingRoot, location, parsedXMLsAndFileNames, parentFolder, wsdlRoot) {
    if (!location) {
      return undefined;
    }
    const target = path.resolve(parentFolder || '', location),
      tuple = parsedXMLsAndFileNames.find((candidate) => {
        return candidate.parsed !== processingRoot &&
          (path.resolve(candidate.fileName) === target || candidate.fileName === location);
      });
    if (!tuple) {
      return undefined;
    }
    if (Object.keys(tuple.parsed).some((key) => { return getQNameLocal(key) === wsdlRoot; })) {
      return { found: tuple.parsed, schemaPrefix: '', type: 'wsdl' };
    }
    return { found: tuple.parsed, schemaPrefix: getSchemaPrefixFromParsedSchema(tuple.parsed), type: SCHEMA_TAG };
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} WSDLRootFile the array of parsed xmls
   * @param {object} parsedWSDL the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @param {object} wsdlParser the WSDL parser according to WSDL version
   * @param {Array} parsedXMLsAndFileNames array of content files and files names
   * @param {object} processingRoot the current root
   * @param {object} processingRootTag the root tag from the current root
   * @param {object} rootPrincipalPrefix the principla prefix of root file
   * @returns {object} the root
   */
  resolveImportsFromRootFile(WSDLRootFile, parsedWSDL, parsedSchemas, wsdlRoot, attributePlaceHolder,
    wsdlParser, parsedXMLsAndFileNames, processingRoot, processingRootTag, rootPrincipalPrefix) {
    let principalPrefix,
      imports,
      parentFolder = '',
      includes;

    principalPrefix = getPrincipalPrefix(processingRoot, processingRootTag);
    imports = getWSDLImports(processingRoot, principalPrefix, processingRootTag);
    includes = getWSDLIncludes(processingRoot, principalPrefix, processingRootTag);
    parentFolder =
      getFolderNameFromPath(parsedXMLsAndFileNames
        .find((tuple) => { return tuple.parsed === processingRoot; }).fileName);
    imports.forEach((importInformation) => {
      // Several files can share a namespace (xsd:include), so the file the import points to wins over a
      // namespace match.
      let importedFound = this.getDocumentByLocation(processingRoot,
        getAttributeByName(importInformation, ATTRIBUTE_SCHEMALOCATION) ||
          getAttributeByName(importInformation, ATTRIBUTE_LOCATION),
        parsedXMLsAndFileNames, parentFolder, wsdlRoot) ||
        this.getParsedWSDLOrSchemaByTargetNamespace(
          processingRoot,
          parsedWSDL,
          parsedSchemas,
          getAttributeByName(importInformation, ATTRIBUTE_NAMESPACE),
          processingRootTag,
          principalPrefix
        );
      if (importedFound.found) {
        // The merged text keeps every wsdl:import, so warnings learn which ones were loaded from here.
        this.loadedImports.push({ namespace: getAttributeByName(importInformation, ATTRIBUTE_NAMESPACE),
          location: getAttributeByName(importInformation, ATTRIBUTE_LOCATION) });
        this.assignImportedProperties(WSDLRootFile, importedFound, parsedWSDL, parsedSchemas, wsdlRoot,
          principalPrefix, attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, importedFound.type,
          rootPrincipalPrefix);
      }
    });

    includes.forEach((importInformation) => {
      // xsd:include uses schemaLocation; a WSDL 2.0 include uses location.
      const location = getAttributeByName(importInformation, ATTRIBUTE_SCHEMALOCATION) ||
        getAttributeByName(importInformation, ATTRIBUTE_LOCATION);
      let importedFound = this.getDocumentByLocation(processingRoot, location, parsedXMLsAndFileNames,
        parentFolder, wsdlRoot) || (location ? this.getParsedWSDLOrSchemaBySchemaLocation(
        processingRoot,
        parsedWSDL,
        parsedSchemas,
        location,
        wsdlRoot,
        principalPrefix,
        parsedXMLsAndFileNames,
        parentFolder
      ) : {});
      if (importedFound.found) {
        // Same-namespace schemas are combined in the root's types, so an included schema goes there too.
        this.assignImportedProperties(WSDLRootFile, importedFound, parsedWSDL, parsedSchemas, wsdlRoot,
          principalPrefix, attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, importedFound.type,
          rootPrincipalPrefix);
      }
    });

    return WSDLRootFile;
  }

  /**
   * Merges an imported WSDL's elements into the root definitions
   * @param {object} root the parsed root file
   * @param {object} importedTag the imported tag object
   * @param {object} parsedWSDL the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {string} principalPrefix the wsdl principal prefix
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @param {object} wsdlParser the WSDL parser according to WSDL version
   * @param {Array} parsedXMLsAndFileNames the parsed files and names
   * @param {object} rootPrincipalPrefix the principla prefix of root file
   * @returns {object} the root
   */
  assignImportedPropertiesDefinitions(root, importedTag, parsedWSDL, parsedSchemas, wsdlRoot, principalPrefix,
    attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, rootPrincipalPrefix
  ) {
    const rootDefinitions = root[rootPrincipalPrefix + wsdlRoot];
    let definitionsProperty = importedTag[principalPrefix + wsdlRoot],
      hasImports = wsdlHasImports(importedTag, principalPrefix, wsdlRoot);
    if (hasImports) {
      this.resolveImportsFromRootFile(root, parsedWSDL, parsedSchemas, wsdlRoot,
        attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, importedTag, wsdlRoot, rootPrincipalPrefix);
    }
    definitionsProperty = this.alignNamespacePrefixes(rootDefinitions, definitionsProperty, attributePlaceHolder);
    Object.keys(definitionsProperty).forEach((importedProperty) => {
      const value = definitionsProperty[importedProperty],
        isWSDLElement = principalPrefix ?
          importedProperty.startsWith(principalPrefix) :
          !importedProperty.includes(':'),
        localName = isWSDLElement ? importedProperty.slice(principalPrefix.length) : importedProperty,
        rootProperty = isWSDLElement ? rootPrincipalPrefix + localName : importedProperty;
      if (importedProperty.startsWith(attributePlaceHolder)) {
        // The root keeps its own name and target namespace; only missing prefix declarations are added.
        if (importedProperty.startsWith(attributePlaceHolder + 'xmlns') && !(importedProperty in rootDefinitions)) {
          rootDefinitions[importedProperty] = value;
        }
        return;
      }
      if (isWSDLElement && (localName === IMPORT_TAG || localName === INCLUDE_TAG)) {
        return;
      }
      if (isWSDLElement && localName === ATTRIBUTE_TYPES) {
        this.mergeTypesTags(rootDefinitions, rootProperty, value);
        return;
      }
      if (isWSDLElement && localName === DOCUMENTATION_TAG) {
        if (!(rootProperty in rootDefinitions)) {
          rootDefinitions[rootProperty] = value;
        }
        return;
      }
      // QName references need the namespace of the file that defines each component (WSDL 1.1 section 2.1.1).
      [].concat(value).forEach((component) => {
        if (component && typeof component === 'object' && !this.mergedNamespaces.has(component)) {
          this.mergedNamespaces.set(component, definitionsProperty[attributePlaceHolder + TARGET_NAMESPACE_SPEC]);
        }
      });
      this.mergeProperty(rootDefinitions, rootProperty, value);
    });
  }

  /**
   * Makes the imported definitions use prefixes the root can resolve: missing declarations are copied, and a
   * prefix the root binds to another namespace is renamed in the imported content
   * @param {object} rootDefinitions the root definitions node
   * @param {object} importedDefinitions the imported definitions node
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @returns {object} the imported definitions, with conflicting prefixes renamed
   */
  alignNamespacePrefixes(rootDefinitions, importedDefinitions, attributePlaceHolder) {
    const declarationPrefix = attributePlaceHolder + 'xmlns:',
      renames = {};
    Object.keys(importedDefinitions).forEach((key) => {
      if (!key.startsWith(declarationPrefix)) {
        return;
      }
      const prefix = key.slice(declarationPrefix.length),
        rootNamespace = rootDefinitions[key];
      if (rootNamespace !== undefined && rootNamespace !== importedDefinitions[key]) {
        let index = 1;
        while (rootDefinitions[declarationPrefix + prefix + index] !== undefined ||
          importedDefinitions[declarationPrefix + prefix + index] !== undefined) {
          index++;
        }
        renames[prefix] = prefix + index;
      }
    });
    if (Object.keys(renames).length === 0) {
      return importedDefinitions;
    }
    let renameQName = (value) => {
        const match = typeof value === 'string' && (/^([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)$/).exec(value);
        return match && renames[match[1]] ? renames[match[1]] + ':' + match[2] : value;
      },
      renameNode = (node) => {
        if (Array.isArray(node)) {
          return node.map(renameNode);
        }
        if (!node || typeof node !== 'object') {
          return node;
        }
        return Object.keys(node).reduce((renamed, key) => {
          let newKey = key;
          if (key.startsWith(declarationPrefix) && renames[key.slice(declarationPrefix.length)]) {
            newKey = declarationPrefix + renames[key.slice(declarationPrefix.length)];
          }
          else if (!key.startsWith(attributePlaceHolder)) {
            newKey = renameQName(key);
          }
          renamed[newKey] = key.startsWith(attributePlaceHolder) ? renameQName(node[key]) : renameNode(node[key]);
          return renamed;
        }, {});
      };
    return renameNode(importedDefinitions);
  }

  /**
   * Adds an imported WSDL's schemas to the root's single types element
   * @param {object} rootDefinitions the root definitions node
   * @param {string} rootTypesKey the types key with the root prefix
   * @param {object} importedTypes the imported types node or nodes
   * @returns {undefined} nothing
   */
  mergeTypesTags(rootDefinitions, rootTypesKey, importedTypes) {
    const toArray = (value) => { return value === undefined ? [] : (Array.isArray(value) ? value : [value]); },
      importedTypesList = toArray(importedTypes);
    let rootTypes = toArray(rootDefinitions[rootTypesKey])[0];
    if (!rootTypes || typeof rootTypes !== 'object') {
      rootTypes = {};
      rootDefinitions[rootTypesKey] = rootTypes;
    }
    else if (Array.isArray(rootDefinitions[rootTypesKey])) {
      rootDefinitions[rootTypesKey] = rootTypes;
    }
    importedTypesList.forEach((types) => {
      Object.keys(types || {}).forEach((key) => {
        rootTypes[key] = toArray(rootTypes[key]).concat(toArray(types[key]))
          .filter((schema, index, all) => { return all.indexOf(schema) === index; });
      });
    });
  }

  /**
   * Appends an imported element list to the root's list of the same element
   * @param {object} rootDefinitions the root definitions node
   * @param {string} rootProperty the element key in the root
   * @param {object} importedPropertyValue the imported element or elements
   * @returns {undefined} nothing
   */
  mergeProperty(rootDefinitions, rootProperty, importedPropertyValue) {
    const toArray = (value) => { return value === undefined ? [] : (Array.isArray(value) ? value : [value]); };
    rootDefinitions[rootProperty] = toArray(rootDefinitions[rootProperty]).concat(toArray(importedPropertyValue));
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} root the root file parsed
   * @param {object} importedTag the imported tag object
   * @param {object} parsedWSDL the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} wsdlRoot the wsdl root according to the version
   * @param {string} principalPrefix the wsdl principal prefix
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @param {string} schemaPrefix the namespace prefix from the schema
   * @param {string} wsdlParser the wsdl parser object
   * @param {string} parsedXMLsAndFileNames the parsed files and names
   * @param {string} rootPrincipalPrefix the namespace prefix from the schema
   * @returns {object} undefined
   */
  assignImportedPropertiesSchema(root, importedTag, parsedWSDL, parsedSchemas, wsdlRoot, principalPrefix,
    attributePlaceHolder, schemaPrefix, wsdlParser, parsedXMLsAndFileNames, rootPrincipalPrefix) {
    let schemaProperty = importedTag[schemaPrefix + SCHEMA_TAG],
      existingTypes = getArrayFrom(
        getNodeByName(root[rootPrincipalPrefix + wsdlRoot], rootPrincipalPrefix, ATTRIBUTE_TYPES)
      );

    if (!existingTypes || existingTypes.length === 0) {
      this.assignImportedPropertiesSchemaNotTypesTag(root, rootPrincipalPrefix, wsdlRoot, importedTag);
    }
    else {
      let schemasInType = this.getExistingSchemasInFirstTypeTag(existingTypes, importedTag);
      if (schemasInType.length === 0) {
        existingTypes[0][schemaPrefix + SCHEMA_TAG] = schemaProperty;
      }
      else {
        let typesInRoot = existingTypes,
          targetType,
          schemasFromType;
        targetType = this.getTargetTypeToMergeSchema(typesInRoot);
        schemasFromType = targetType[schemaPrefix + SCHEMA_TAG];
        if (Array.isArray(schemasFromType)) {
          let schemasToPush = [],
            alreadyAdded = schemasFromType.find((schema) => { return schema === schemaProperty; });
          if (alreadyAdded) {
            return;
          }
          schemasFromType.forEach((existingSchema) => {
            if (existingSchema !== schemaProperty) {
              let wasMerged = this.checkAndMergeSchemas(existingSchema, schemaProperty, schemaPrefix, targetType);
              if (!wasMerged) {
                let alreadyAdded = schemasToPush.find((added) => {
                  return added === schemaProperty;
                });
                if (!alreadyAdded) {
                  schemasToPush.push(schemaProperty);
                }
              }
            }
          });
          schemasFromType.push(...schemasToPush);
        }
        else if (schemasFromType) {
          let wasMerged = this.checkAndMergeSchemas(schemasFromType, schemaProperty, schemaPrefix, targetType);
          if (!wasMerged) {
            let arraySchemas = [schemasFromType, schemaProperty];
            targetType[schemaPrefix + SCHEMA_TAG] = arraySchemas;
          }
        }
        else {
          existingTypes[0][schemaPrefix + SCHEMA_TAG] = schemaProperty;
        }
      }
    }

    if (Object.keys(schemaProperty).some((importedProperty) => {
      return importedProperty === schemaPrefix + IMPORT_TAG || importedProperty === schemaPrefix + INCLUDE_TAG;
    })) {
      this.resolveImportsFromRootFile(root, parsedWSDL, parsedSchemas,
        wsdlRoot, attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, importedTag, SCHEMA_TAG,
        rootPrincipalPrefix);
    }
  }

  /**
   * locates the types tag where we are going to merge
   * @param {Array} typesInRoot the array of existing types
   * @returns {object} the target type to merge the schemas
   */
  getTargetTypeToMergeSchema(typesInRoot) {
    return Array.isArray(typesInRoot) ? typesInRoot[0] : typesInRoot;
  }

  /**
   * Gets the import information and assign it to the root
   * @param {Array} existingTypes the array of existing types
   * @param {object} importedTag the imported tag to exclude it from the filter
   * @returns {Array} schema tags in type tag
   */
  getExistingSchemasInFirstTypeTag(existingTypes, importedTag) {
    return getNodeByQNameLocalArray(existingTypes[0], SCHEMA_TAG).filter((schema) => {
      return schema !== importedTag;
    });
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} root the root file parsed
   * @param {object} rootPrincipalPrefix the prinpipal prefix for this root
   * @param {string} wsdlRoot the root Tag from this root object
   * @param {object} importedTag the tag object that is being imported
   * @returns {object} undefined
   */
  assignImportedPropertiesSchemaNotTypesTag(root, rootPrincipalPrefix, wsdlRoot, importedTag) {
    root[rootPrincipalPrefix + wsdlRoot][rootPrincipalPrefix + ATTRIBUTE_TYPES] = [];
    root[rootPrincipalPrefix + wsdlRoot][rootPrincipalPrefix + ATTRIBUTE_TYPES].push(importedTag);
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} rootSchema the root file parsed
   * @param {object} importedSchema the imported tag object
   * @param {string} schemaPrefix the namespace prefix from the schema
   * @returns {object} undefined
   */
  checkAndMergeSchemas(rootSchema, importedSchema, schemaPrefix) {
    let willMerge = this.isSameNamespaceSchema(rootSchema, importedSchema);
    if (willMerge) {
      this.mergeTypesFromImportedToRootSchema(rootSchema, schemaPrefix + COMPLEX_TYPE_TAG,
        rootSchema[schemaPrefix + COMPLEX_TYPE_TAG], importedSchema[schemaPrefix + COMPLEX_TYPE_TAG]);
      this.mergeTypesFromImportedToRootSchema(rootSchema, schemaPrefix + ATTRIBUTE_ELEMENT,
        rootSchema[schemaPrefix + ATTRIBUTE_ELEMENT], importedSchema[schemaPrefix + ATTRIBUTE_ELEMENT]);
      this.mergeTypesFromImportedToRootSchema(rootSchema, schemaPrefix + GROUP_TAG,
        rootSchema[schemaPrefix + GROUP_TAG], importedSchema[schemaPrefix + GROUP_TAG]);
      this.mergeTypesFromImportedToRootSchema(rootSchema, schemaPrefix + SIMPLE_TYPE_TAG,
        rootSchema[schemaPrefix + SIMPLE_TYPE_TAG], importedSchema[schemaPrefix + SIMPLE_TYPE_TAG]);
      this.mergePropertiesFromImportedToRootSchema(rootSchema, importedSchema);
      return true;
    }
    return false;
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} rootSchema the root file parsed
   * @param {object} importedSchema the imported tag object
   * @param {string} schemaPrefix the namespace prefix from the schema
   * @returns {object} undefined
   */
  mergePropertiesFromImportedToRootSchema(rootSchema, importedSchema) {
    Object.keys(importedSchema).forEach((importedProperty) => {
      let hasProperty = Object.keys(rootSchema).find((rootProperty) => { return rootProperty === importedProperty; });
      if (!hasProperty) {
        rootSchema[importedProperty] = importedSchema[importedProperty];
      }
    });
  }

  /**
   *  Merge the types from the imported tag to the root
   * @param {object} rootSchema the root file parsed
   * @param {string} rootPropertyFullName the root property name to merge with prefix
   * @param {object} rootPropertyValue the root property value
   * @param {object} importedPropertyValue the imported tag object value
   * @param {string} schemaPrefix the namespace prefix from the schema
   * @returns {object} undefined
   */
  mergeTypesFromImportedToRootSchema(rootSchema, rootPropertyFullName, rootPropertyValue, importedPropertyValue) {
    if (importedPropertyValue === undefined) {
      return;
    }
    const importedValues = Array.isArray(importedPropertyValue) ? importedPropertyValue : [importedPropertyValue];
    if (rootPropertyValue === undefined) {
      rootSchema[rootPropertyFullName] = importedPropertyValue;
    }
    else if (Array.isArray(rootPropertyValue)) {
      rootPropertyValue.push(...importedValues);
    }
    else {
      rootSchema[rootPropertyFullName] = [rootPropertyValue, ...importedValues];
    }
  }

  /**
   *  identifies if the root schema and the imported have the same target namespace
   * @param {object} rootSchema the root file parsed
   * @param {string} imported the imported schema
   * @returns {object} undefined
   */
  isSameNamespaceSchema(rootSchema, imported) {
    let rootTargetNamespace = getAttributeByName(rootSchema, TARGET_NAMESPACE_SPEC),
      importedtargetNamespace = getAttributeByName(imported, TARGET_NAMESPACE_SPEC);
    if (rootTargetNamespace !== '' && importedtargetNamespace !== '') {
      return rootTargetNamespace === importedtargetNamespace;
    }
    return false;
  }

  /**
   * Gets the import information and assign it to the root
   * @param {object} WSDLRootFile the parsed root file
   * @param {object} importedTag the imported tag object
   * @param {object} parsedWSDL the array of parsed xmls
   * @param {object} parsedSchemas the array of parsed xmls
   * @param {string} wsdlRoot the WSDL root according to the version
   * @param {object} principalPrefix the WSDL principal prefix
   * @param {string} attributePlaceHolder the character for attributes according the xml parser
   * @param {object} wsdlParser the WSDL parser according to WSDL version
   * @param {Array} parsedXMLsAndFileNames the parsed files and names
   * @param {Array} type the type of the property to merge
   * @param {Array} rootPrincipalPrefix the principal prefix of the root
   * @returns {object} the root
   */
  assignImportedProperties(WSDLRootFile, importedTag, parsedWSDL, parsedSchemas, wsdlRoot, principalPrefix,
    attributePlaceHolder, wsdlParser, parsedXMLsAndFileNames, type, rootPrincipalPrefix) {
    // A file referenced from several places, or in a cycle, is merged once.
    if (this.mergedDocuments.has(importedTag.found)) {
      return;
    }
    this.mergedDocuments.add(importedTag.found);
    if (type === 'wsdl') {
      this.assignImportedPropertiesDefinitions(
        WSDLRootFile,
        importedTag.found,
        parsedWSDL,
        parsedSchemas,
        wsdlRoot,
        principalPrefix,
        attributePlaceHolder,
        wsdlParser,
        parsedXMLsAndFileNames,
        rootPrincipalPrefix
      );
    }
    else {
      let schemaProperties = importedTag.found[importedTag.schemaPrefix + SCHEMA_TAG];
      if (schemaProperties) {
        this.assignImportedPropertiesSchema(
          WSDLRootFile,
          importedTag.found,
          parsedWSDL,
          parsedSchemas,
          wsdlRoot,
          principalPrefix,
          attributePlaceHolder,
          importedTag.schemaPrefix,
          wsdlParser,
          parsedXMLsAndFileNames,
          rootPrincipalPrefix
        );
      }
    }
  }


  /**
   * Gets the parsed objects that are WSDL definitions
   * from the provided list
   * @param {Array} parsedXML the files content parsed
   * @param {string} wsdlRoot the wsdl root according to the WSDL version
   * @returns {string} the version of wsdl
   */
  getParsedWSDLFromAllParsed(parsedXML, wsdlRoot) {
    return parsedXML.filter((parsed) => {
      let schemas = Object.keys(parsed).filter((key) => {
        return key.includes(wsdlRoot);
      });
      if (schemas && schemas.length > 0) {
        return parsed;
      }
    });
  }

  /**
   * Gets the parsed objects that are schema definitions
   * from the provided list
   * @param {Array} parsedXML the files content parsed
   * @returns {string} the version of wsdl
   */
  getParsedSchemasFromAllParsed(parsedXML) {
    return parsedXML.filter((parsed) => {
      let schemas = Object.keys(parsed).filter((key) => {
        return key.includes(SCHEMA_TAG);
      });
      if (schemas && schemas.length > 0) {
        return parsed;
      }
    });
  }

  /**
   * Gets the wsdl version of the files,
   * if the versions are different then throws an error
   * @param {Array} filesContents the files content in strings array
   * @returns {string} the version of wsdl
   */
  getFilesVersion(filesContents) {
    let parserFactory = new WSDLParserFactory(),
      versions = filesContents.map((fileContent) => {
        return parserFactory.getSafeWsdlVersion(fileContent);
      });

    if (versions) {
      if (versions.every((val) => {
        return val === undefined;
      })) {
        throw new UserError(NOT_WSDL_IN_FOLDER);
      }
      let filtered = versions.filter(function (currentVersion) {
        return currentVersion !== undefined;
      });
      if (!filtered.every((currentVersion, i, arr) => {
        return currentVersion === arr[0];
      })) {
        throw new UserError(WSDL_DIFF_VERSION);
      }
      return filtered[0];
    }
  }

  /**
   * Gets the wsdl parser accordint to the version
   * @param {string} version the files content in strings array
   * @returns {object} the WSDL Parser
   */
  getWSDLParser(version) {
    let parserFactory = new WSDLParserFactory();
    return parserFactory.getParserByVersion(version);
  }

  /** Read File asynchronously
   *
   * @param {String} filePath Path of the file.
   * @param {String} encoding encoding
   * @return {String} Contents of the file
   */
  readFileAsync(filePath, encoding) {
    return new Promise((resolve, reject) => {
      fs.readFile(filePath, encoding, (err, data) => {
        if (err) { reject(err); }
        else { resolve(data); }
      });
    });
  }
}


module.exports = {
  WSDLMerger
};
