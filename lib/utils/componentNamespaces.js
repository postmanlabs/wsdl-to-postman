const { getQNameLocal } = require('./XMLParsedUtils'),
  { getQNameNamespace } = require('./WSDLElementUtils'),
  { getChildrenByLocalName } = require('./bindingAttachments'),
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_',
  NAME_ATTRIBUTE = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER + 'name',
  TARGET_NAMESPACE_ATTRIBUTE = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER + 'targetNamespace',
  // The WSDL 1.1 and 2.0 components that other components reference by QName.
  QNAME_COMPONENT_TAGS = ['message', 'portType', 'binding', 'interface'],
  // A side table, not an attribute, so the merged WSDL text (SchemaPack.input.data) never carries it.
  componentNamespaces = new WeakMap();

/**
 * Lists, per merged component tag, the target namespace of the file each component of the merged root comes from
 * @param {object} root the merged root document
 * @param {string} definitionsKey the property of the root's definitions element, e.g. 'wsdl:definitions'
 * @param {Map} mergedNamespaces the target namespace of each imported component node merged into the root
 * @returns {object} { definitions: definitionsKey, components: { <tag property>: [{ name, namespace } or null] } },
 *  null for a component the root defines itself, in the order of the tag's nodes
 */
function getComponentPositions(root, definitionsKey, mergedNamespaces) {
  const definitions = root && root[definitionsKey],
    components = {};
  if (!definitions || typeof definitions !== 'object') {
    return undefined;
  }
  Object.keys(definitions).filter((key) => {
    return !key.startsWith(PARSER_ATTRIBUTE_NAME_PLACE_HOLDER) && QNAME_COMPONENT_TAGS.includes(getQNameLocal(key));
  }).forEach((key) => {
    components[key] = [].concat(definitions[key]).map((component) => {
      return mergedNamespaces.has(component) ?
        { name: component[NAME_ATTRIBUTE], namespace: mergedNamespaces.get(component) } :
        null;
    });
  });
  return { definitions: definitionsKey, components };
}

/**
 * Remembers the target namespace of the merged components of a parsed merged WSDL, which its text does not keep
 * @param {object} parsedXml the merged WSDL parsed again from its text
 * @param {object} positions the result of getComponentPositions for that text
 * @returns {undefined} nothing
 */
function assignComponentNamespaces(parsedXml, positions) {
  const definitions = positions && parsedXml && parsedXml[positions.definitions];
  if (!definitions || typeof definitions !== 'object') {
    return;
  }
  Object.keys(positions.components).forEach((key) => {
    const nodes = definitions[key] === undefined ? [] : [].concat(definitions[key]),
      entries = positions.components[key];
    // The text is written from the merged root, so a node that is not where it was is not the same component.
    if (nodes.length !== entries.length) {
      return;
    }
    nodes.forEach((node, index) => {
      const entry = entries[index];
      if (entry && node && typeof node === 'object' && node[NAME_ATTRIBUTE] === entry.name) {
        componentNamespaces.set(node, entry.namespace);
      }
    });
  });
}

/**
 * Combines the positions of a merge whose root was itself the text of an earlier merge
 * @param {object} earlier the positions of the earlier merge, undefined when there was none
 * @param {object} later the positions of the merge of its text
 * @returns {object} the positions of the later merge, its root's own components taking the earlier namespaces
 */
function combineComponentPositions(earlier, later) {
  if (!earlier || !later || earlier.definitions !== later.definitions) {
    return later;
  }
  const components = {};
  Object.keys(later.components).forEach((key) => {
    const earlierEntries = earlier.components[key] || [];
    components[key] = later.components[key].map((entry, index) => {
      return entry || earlierEntries[index] || null;
    });
  });
  return { definitions: later.definitions, components };
}

/**
 * Returns the target namespace a WSDL component is defined in
 * @param {object} component the parsed component node
 * @param {object} definitions the parsed definitions node the component is in
 * @returns {string} the namespace of the file it was merged from, else the definitions' targetNamespace
 */
function getComponentNamespace(component, definitions) {
  if (componentNamespaces.has(component)) {
    return componentNamespaces.get(component);
  }
  return definitions ? definitions[TARGET_NAMESPACE_ATTRIBUTE] : undefined;
}

/**
 * Finds the WSDL component a QName references: the one of that local name in the namespace bound to its prefix,
 * else the first one of that local name (WSDL 1.1 section 2.1.1)
 * @param {Array} components the parsed components of one kind, undefined when there are none
 * @param {string} qName the reference as written
 * @param {Array} scopeNodes the parsed nodes whose namespace declarations are in scope for it, innermost first
 * @param {object} definitions the parsed definitions node
 * @param {function} namespaceOf returns the namespace of a component, by default the one it is defined in
 * @returns {object} { component, mismatch }: component undefined when none has the local name; mismatch
 *  { namespace, definedIn } when the prefix is bound to a namespace that defines none of them
 */
function findComponentByQName(components, qName, scopeNodes, definitions,
  namespaceOf = (component) => { return getComponentNamespace(component, definitions); }) {
  const local = getQNameLocal(qName),
    sameName = (components || []).filter((component) => {
      return component && typeof component === 'object' && component[NAME_ATTRIBUTE] === local;
    }),
    namespace = typeof qName === 'string' ? getQNameNamespace(qName, scopeNodes) : undefined;
  let found;
  // An undeclared prefix names no namespace to prefer, so it resolves by local name as before.
  if (sameName.length === 0 || namespace === undefined) {
    return { component: sameName[0] };
  }
  found = sameName.find((component) => { return namespaceOf(component) === namespace; });
  if (found) {
    return { component: found };
  }
  return {
    component: sameName[0],
    mismatch: {
      namespace,
      definedIn: [...new Set(sameName.map(namespaceOf))]
    }
  };
}

/**
 * Returns the portType a portType operation belongs to
 * @param {object} definitions the parsed definitions node
 * @param {object} operation the parsed portType operation node
 * @returns {object} the parsed portType node, undefined when none holds the operation
 */
function getPortTypeOfOperation(definitions, operation) {
  return getChildrenByLocalName(definitions, 'portType').find((portType) => {
    return getChildrenByLocalName(portType, 'operation').includes(operation);
  });
}

/**
 * Writes the namespaces a component is defined in for a warning message
 * @param {Array} namespaces the namespaces, undefined for no namespace
 * @returns {string} the quoted namespaces separated by commas
 */
function formatNamespaces(namespaces) {
  return namespaces.map((namespace) => {
    return namespace === undefined ? 'no namespace' : `"${namespace}"`;
  }).join(', ');
}

module.exports = {
  getComponentPositions,
  assignComponentNamespaces,
  combineComponentPositions,
  getComponentNamespace,
  findComponentByQName,
  getPortTypeOfOperation,
  formatNamespaces
};
