const {
    decodeAttributeValue,
    getQNamePrefix,
    getQNameLocal
  } = require('./XMLParsedUtils'),
  { MAX_COPIES } = require('./SOAPBody'),
  { generatePrefixedElementName } = require('./WSDLElementUtils'),
  XSD_NAMESPACE = 'http://www.w3.org/2001/XMLSchema',
  XML_NAMESPACE = 'xmlns',
  MAX_OCCURS = 'maxOccurs',
  MIN_OCCURS = 'minOccurs',
  INDEXED_KINDS = ['element', 'complexType', 'group', 'attribute', 'attributeGroup'],
  PARTICLE_TAGS = ['element', 'sequence', 'choice', 'all', 'group'],
  // fixed first: it is the only valid value, and a declaration cannot have both.
  VALUE_CONSTRAINTS = ['fixed', 'default'],
  CONTENT_TAGS = ['simpleContent', 'complexContent'],
  DERIVATION_TAGS = ['extension', 'restriction'];

/**
 * Returns a value as an array
 * @param {*} value a parsed node, an array of them or nothing
 * @returns {Array} the array
 */
function toArray(value) {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * Returns how many times a sample writes a particle: max(2, minOccurs) when it may repeat, once otherwise
 * @param {object} node the parsed particle (element, sequence, choice, group ref or any)
 * @param {string} parserPlaceholder the parser prefix for attributes
 * @returns {number} the number of copies
 */
function getCopies(node, parserPlaceholder) {
  if (!node || typeof node !== 'object' || node[parserPlaceholder + MAX_OCCURS] === undefined) {
    return 1;
  }
  const maxOccurs = String(node[parserPlaceholder + MAX_OCCURS]).trim(),
    minOccurs = Number(String(node[parserPlaceholder + MIN_OCCURS] === undefined ? '' :
      node[parserPlaceholder + MIN_OCCURS]).trim());
  if (maxOccurs !== 'unbounded' && !(Number(maxOccurs) >= 2)) {
    return 1;
  }
  return Math.max(2, Number.isInteger(minOccurs) ? minOccurs : 0);
}

/**
 * Tells whether an Element child is an attribute
 * @param {Element} child the child
 * @returns {boolean} true for an attribute
 */
function isAttribute(child) {
  return !child || String(child.name).startsWith('@');
}

/**
 * Returns the value constraint written on an element or attribute node
 * @param {object} node the parsed declaration or ref
 * @param {string} parserPlaceholder the parser prefix for attributes
 * @returns {string} the decoded fixed or default value, undefined when there is none
 */
function getWrittenValueConstraint(node, parserPlaceholder) {
  const value = VALUE_CONSTRAINTS.map((name) => { return node[parserPlaceholder + name]; }).find((written) => {
    return written !== undefined;
  });
  return value === undefined ? undefined : decodeAttributeValue(value);
}

/**
 * Content models of the schema components, read from the parsed XSD before maxOccurs is removed for xsd2jsonschema,
 * so that samples can still repeat the particles that may occur more than once
 */
class ParticleIndex {

  /**
   * @param {string} parserPlaceholder the parser prefix for attributes
   * @param {Array} wsdlNamespaces the namespaces declared on the WSDL root (NameSpace objects)
   * @param {Function} getChildTagOrder returns the tags of a parsed node's children in document order (optional)
   */
  constructor(parserPlaceholder, wsdlNamespaces, getChildTagOrder) {
    this.parserPlaceholder = parserPlaceholder;
    this.wsdlNamespaces = Array.isArray(wsdlNamespaces) ? wsdlNamespaces : [];
    this.getChildTagOrder = typeof getChildTagOrder === 'function' ? getChildTagOrder : () => { return undefined; };
    this.components = new Map();
    this.models = new WeakMap();
    this.recursive = new Map();
    this.elementRefs = new Map();
    this.soapArrays = new WeakMap();
  }

  /**
   * Records a SOAP-encoded array type that the schema copy writes as a sequence of its members
   * @param {object} typeNode the complexType node of the copy
   * @param {object} arrayType { itemType, ranks, dimensions } read from wsdl:arrayType, itemType the QName as written
   *  in the copy
   * @returns {undefined} nothing
   */
  addSoapArray(typeNode, arrayType) {
    this.soapArrays.set(typeNode, arrayType);
  }

  /**
   * Returns the SOAP-encoded array a complex type of the schema copy stands for
   * @param {object} typeNode the complexType node
   * @param {object} schema the indexed schema of the type
   * @returns {object} { itemType: { namespace, local, prefix }, ranks, dimensions }, undefined for other types
   */
  getSoapArray(typeNode, schema) {
    const arrayType = typeNode && typeof typeNode === 'object' ? this.soapArrays.get(typeNode) : undefined;
    if (!arrayType) {
      return undefined;
    }
    return { ...arrayType, itemType: this.getTypeName(arrayType.itemType, { node: typeNode }, schema) };
  }

  /**
   * Resolves the QName of a type
   * @param {string} qName the QName as written
   * @param {object} scope the node it is written on and its ancestors
   * @param {object} schema the indexed schema of the node
   * @returns {object} { namespace, local, prefix }, namespace undefined when the prefix is not declared
   */
  getTypeName(qName, scope, schema) {
    return { ...this.resolveQName(qName, scope, schema), prefix: getQNamePrefix(qName) };
  }

  /**
   * Returns the type of an element declaration, which SOAP encoding names in xsi:type
   * @param {object} declaration the parsed element (global or local, or a ref)
   * @param {object} scope the declaration and its ancestors
   * @param {object} schema the indexed schema of the declaration
   * @returns {object} { xsdType, soapArray }, each undefined when unknown (an anonymous type has no name)
   */
  getDeclarationType(declaration, scope, schema) {
    const ref = declaration[this.parserPlaceholder + 'ref'],
      typeName = declaration[this.parserPlaceholder + 'type'],
      global = ref !== undefined ? this.lookup('element', ref, scope, schema) : undefined,
      type = ref === undefined && typeName !== undefined ? this.lookup('complexType', typeName, scope, schema) :
        undefined;
    if (ref !== undefined) {
      return global ? this.getDeclarationType(global.node, { node: global.node }, global.schema) : {};
    }
    if (typeName === undefined) {
      return { soapArray: this.getSoapArray(toArray(declaration[schema.prefixFilter + 'complexType'])[0], schema) };
    }
    return {
      xsdType: this.getTypeName(typeName, scope, schema),
      soapArray: type ? this.getSoapArray(type.node, type.schema) : undefined
    };
  }

  /**
   * Returns the type of a global element
   * @param {string} namespace the element namespace
   * @param {string} name the element local name
   * @returns {object} see getDeclarationType
   */
  getElementType(namespace, name) {
    const component = this.getComponent('element', namespace, name);
    return component ? this.getDeclarationType(component.node, { node: component.node }, component.schema) : {};
  }

  /**
   * Returns the SOAP-encoded array a global complex type stands for
   * @param {string} namespace the type namespace
   * @param {string} name the type local name
   * @returns {object} see getSoapArray
   */
  getComplexTypeSoapArray(namespace, name) {
    const component = this.getComponent('complexType', namespace, name);
    return component ? this.getSoapArray(component.node, component.schema) : undefined;
  }

  /**
   * Returns the value constraint (XML Schema Part 1 section 3.3.1) that applies to an element or attribute: the one
   * written on the declaration or ref, else, for a ref, the referenced global declaration's
   * @param {object} declaration the parsed element or attribute (global or local, or a ref)
   * @param {object} scope the declaration and its ancestors
   * @param {object} schema the indexed schema of the declaration
   * @param {string} kind element or attribute
   * @returns {string} the decoded value, undefined when there is none
   */
  getValueConstraint(declaration, scope, schema, kind) {
    const written = getWrittenValueConstraint(declaration, this.parserPlaceholder),
      ref = declaration[this.parserPlaceholder + 'ref'],
      global = written === undefined && ref !== undefined ? this.lookup(kind, ref, scope, schema) : undefined;
    return global ? getWrittenValueConstraint(global.node, this.parserPlaceholder) : written;
  }

  /**
   * Returns the value constraint of a global element
   * @param {string} namespace the element namespace
   * @param {string} name the element local name
   * @returns {string} see getValueConstraint
   */
  getElementValueConstraint(namespace, name) {
    const component = this.getComponent('element', namespace, name);
    return component ? getWrittenValueConstraint(component.node, this.parserPlaceholder) : undefined;
  }

  /**
   * Returns the attribute declarations of a global element
   * @param {string} namespace the element namespace
   * @param {string} name the element local name
   * @returns {Array} see getTypeAttributes
   */
  getElementAttributes(namespace, name) {
    const component = this.getComponent('element', namespace, name);
    return component ? this.getDeclarationAttributes(component.node, { node: component.node }, component.schema) : [];
  }

  /**
   * Returns the attribute declarations of a global complex type
   * @param {string} namespace the type namespace
   * @param {string} name the type local name
   * @returns {Array} see getTypeAttributes
   */
  getComplexTypeAttributes(namespace, name) {
    const component = this.getComponent('complexType', namespace, name);
    return component ? this.getTypeAttributes(component.node, undefined, component.schema, new Set()) : [];
  }

  /**
   * Returns the attribute declarations of the element a leaf of a model stands for
   * @param {object} leaf an element or group particle of a model
   * @returns {Array} see getTypeAttributes
   */
  getLeafAttributes(leaf) {
    if (leaf.kind !== 'element') {
      return [];
    }
    const scope = { node: leaf.node, parent: leaf.scope },
      ref = leaf.node[this.parserPlaceholder + 'ref'],
      global = ref !== undefined ? this.lookup('element', ref, scope, leaf.schema) : undefined;
    if (ref !== undefined) {
      return global ? this.getDeclarationAttributes(global.node, { node: global.node }, global.schema) : [];
    }
    return this.getDeclarationAttributes(leaf.node, scope, leaf.schema);
  }

  /**
   * Returns the attribute declarations of the type of an element declaration
   * @param {object} declaration the parsed element (global or local)
   * @param {object} scope the declaration and its ancestors
   * @param {object} schema the indexed schema of the declaration
   * @returns {Array} see getTypeAttributes
   */
  getDeclarationAttributes(declaration, scope, schema) {
    const anonymousType = toArray(declaration[schema.prefixFilter + 'complexType'])[0],
      typeName = declaration[this.parserPlaceholder + 'type'],
      type = typeName !== undefined ? this.lookup('complexType', typeName, scope, schema) : undefined;
    if (anonymousType && typeof anonymousType === 'object') {
      return this.getTypeAttributes(anonymousType, scope, schema, new Set());
    }
    return type ? this.getTypeAttributes(type.node, undefined, type.schema, new Set()) : [];
  }

  /**
   * Returns the attribute declarations of a complex type, its own before those of its attribute groups and base
   * @param {object} typeNode the parsed complexType, attributeGroup, extension or restriction
   * @param {object} scope the ancestors of the type node
   * @param {object} schema the indexed schema of the type
   * @param {Set} visited the nodes already read, which cuts circular groups and derivations
   * @returns {Array} { name, namespace, node, scope, schema } per attribute or attribute ref, name its local name,
   *  namespace '' when unqualified and scope the ancestors of node
   */
  getTypeAttributes(typeNode, scope, schema, visited) {
    if (!typeNode || typeof typeNode !== 'object' || visited.has(typeNode)) {
      return [];
    }
    visited.add(typeNode);
    const prefixFilter = schema.prefixFilter,
      typeScope = { node: typeNode, parent: scope },
      own = toArray(typeNode[prefixFilter + 'attribute']).filter((node) => {
        return node && typeof node === 'object';
      }).map((node) => {
        const ref = node[this.parserPlaceholder + 'ref'],
          form = node[this.parserPlaceholder + 'form'],
          isQualified = form === undefined ? schema.attributeFormDefault : String(form).trim() === 'qualified',
          namespace = ref === undefined ? (isQualified ? schema.targetNamespace : '') :
            this.resolveQName(ref, { node, parent: typeScope }, schema).namespace;
        return { name: getQNameLocal(ref === undefined ? node[this.parserPlaceholder + 'name'] : ref),
          // An undeclared prefix is read as the declaring schema's, as lookup does.
          namespace: namespace === undefined ? schema.targetNamespace : namespace, node, scope: typeScope, schema };
      }),
      groups = toArray(typeNode[prefixFilter + 'attributeGroup']).reduce((all, node) => {
        const ref = node && typeof node === 'object' ? node[this.parserPlaceholder + 'ref'] : undefined,
          group = ref !== undefined ? this.lookup('attributeGroup', ref, { node, parent: typeScope }, schema) :
            undefined;
        return group ? all.concat(this.getTypeAttributes(group.node, undefined, group.schema, visited)) : all;
      }, []),
      derived = CONTENT_TAGS.reduce((all, contentTag) => {
        return toArray(typeNode[prefixFilter + contentTag]).reduce((contents, content) => {
          const contentScope = { node: content, parent: typeScope };
          return DERIVATION_TAGS.reduce((derivations, derivationTag) => {
            return toArray(content && content[prefixFilter + derivationTag]).reduce((list, derivation) => {
              const baseName = derivation && typeof derivation === 'object' ?
                  derivation[this.parserPlaceholder + 'base'] : undefined,
                base = baseName !== undefined ?
                  this.lookup('complexType', baseName, { node: derivation, parent: contentScope }, schema) :
                  undefined;
              return list.concat(this.getTypeAttributes(derivation, contentScope, schema, visited),
                base ? this.getTypeAttributes(base.node, undefined, base.schema, visited) : []);
            }, derivations);
          }, contents);
        }, all);
      }, []);
    return own.concat(groups, derived);
  }

  /**
   * Records on an Element the type of its declaration (Element.xsdType, Element.soapArray)
   * @param {Element} element the element
   * @param {object} type { xsdType, soapArray } as getDeclarationType returns it
   * @returns {undefined} nothing
   */
  setElementType(element, type) {
    if (!element || typeof element !== 'object') {
      return;
    }
    if (type.xsdType) {
      element.xsdType = type.xsdType;
    }
    if (type.soapArray) {
      element.soapArray = type.soapArray;
      // Array members are unqualified (SOAP 1.1 section 5.1, rule 2), and the converter ignores form="unqualified".
      // A member can be the Element of a type named like it, which other fields share, so it is copied.
      if (Array.isArray(element.children)) {
        element.children = element.children.map((member) => {
          return isAttribute(member) ? member : { ...member, elementFormDefault: false };
        });
      }
    }
  }

  /**
   * Indexes the global elements, complex types, groups, attributes and attribute groups of a schema
   * @param {object} schemaTag the parsed schema tag
   * @param {string} prefixFilter the XSD prefix filter of the schema, e.g. 'xsd:'
   * @param {string} targetNamespace the target namespace of the schema
   * @param {object} declarations the node whose xmlns attributes resolve the schema's QNames (the schema tag by
   *  default)
   * @returns {object} the indexed schema, which resolves QNames of its nodes
   */
  addSchema(schemaTag, prefixFilter, targetNamespace, declarations = schemaTag) {
    const schema = { index: this, prefixFilter, targetNamespace: targetNamespace || '', declarations,
      attributeFormDefault: String(schemaTag[this.parserPlaceholder + 'attributeFormDefault']).trim() === 'qualified' };
    INDEXED_KINDS.forEach((kind) => {
      toArray(schemaTag[prefixFilter + kind]).forEach((node) => {
        const name = node && typeof node === 'object' ? node[this.parserPlaceholder + 'name'] : undefined,
          key = this.getKey(kind, schema.targetNamespace, name);
        // The first declaration wins, as it does when the elements are built.
        if (name !== undefined && !this.components.has(key)) {
          this.components.set(key, { kind, node, schema });
        }
      });
    });
    this.indexElementRefs(schemaTag, undefined, schema);
    // The new components can close reference cycles through the indexed ones.
    this.recursive.clear();
    return schema;
  }

  /**
   * Records what each element ref of a schema resolves to, as the converter only keeps the ref as written
   * @param {object} node a parsed node of the schema
   * @param {object} scope the ancestors of the node's children
   * @param {object} schema the indexed schema
   * @returns {undefined} nothing
   */
  indexElementRefs(node, scope, schema) {
    Object.keys(node).forEach((key) => {
      if (key.startsWith(this.parserPlaceholder) || !key.startsWith(schema.prefixFilter)) {
        return;
      }
      toArray(node[key]).forEach((child) => {
        if (!child || typeof child !== 'object') {
          return;
        }
        const childScope = { node: child, parent: scope },
          ref = child[this.parserPlaceholder + 'ref'],
          refKey = schema.targetNamespace + '|' + ref;
        if (key === schema.prefixFilter + 'element' && typeof ref === 'string') {
          const resolved = this.resolveQName(ref, childScope, schema),
            candidates = this.elementRefs.get(refKey) || [];
          // A prefix declared on the ref node can stand for another namespace elsewhere in the schema.
          if (resolved.namespace !== undefined && !candidates.some((candidate) => {
            return candidate.namespace === resolved.namespace;
          })) {
            this.elementRefs.set(refKey, candidates.concat([resolved]));
          }
        }
        this.indexElementRefs(child, childScope, schema);
      });
    });
  }

  /**
   * Returns what an element ref written in a schema resolves to
   * @param {string} targetNamespace the target namespace of the schema the ref is written in
   * @param {string} qName the ref as written
   * @param {string} namespace the namespace of the element the converter resolved the ref to (optional), which
   *  tells apart refs written the same with the prefix bound to different namespaces
   * @returns {object} { namespace, local }, undefined when no such ref is indexed or its prefix is not declared
   */
  resolveElementRef(targetNamespace, qName, namespace) {
    const candidates = this.elementRefs.get((targetNamespace || '') + '|' + qName) || [];
    return candidates.find((candidate) => { return candidate.namespace === namespace; }) || candidates[0];
  }

  /**
   * Returns the key of a component
   * @param {string} kind element, complexType or group
   * @param {string} namespace the component namespace
   * @param {string} name the local name
   * @returns {string} the key
   */
  getKey(kind, namespace, name) {
    return kind + '|' + (namespace || '') + '|' + name;
  }

  /**
   * Resolves a QName written on a node
   * @param {string} qName the QName
   * @param {object} scope the node and its ancestors as { node, parent }, innermost first
   * @param {object} schema the indexed schema of the node
   * @returns {object} { namespace, local }, namespace undefined when the prefix is not declared
   */
  resolveQName(qName, scope, schema) {
    const prefix = getQNamePrefix(qName),
      declaration = this.parserPlaceholder + XML_NAMESPACE + (prefix ? ':' + prefix : ''),
      local = prefix ? getQNameLocal(qName) : String(qName),
      wsdlNamespace = prefix ? this.wsdlNamespaces.find((namespace) => { return namespace.key === prefix; }) :
        undefined;
    // WCF declares prefixes on the element that uses them, so the node itself is checked first.
    for (let current = scope; current; current = current.parent) {
      if (current.node && current.node[declaration] !== undefined) {
        return { namespace: String(current.node[declaration]), local };
      }
    }
    if (schema.declarations && schema.declarations[declaration] !== undefined) {
      return { namespace: String(schema.declarations[declaration]), local };
    }
    return { namespace: wsdlNamespace ? wsdlNamespace.url : undefined, local };
  }

  /**
   * Finds the component a QName refers to
   * @param {string} kind element, complexType or group
   * @param {string} qName the QName
   * @param {object} scope the referencing node and its ancestors
   * @param {object} schema the indexed schema of the referencing node
   * @returns {object} { node, schema }, undefined when not indexed
   */
  lookup(kind, qName, scope, schema) {
    const { namespace, local } = this.resolveQName(qName, scope, schema);
    if (namespace === XSD_NAMESPACE) {
      return undefined;
    }
    // An undeclared prefix is read as the declaring schema's, so a sloppy QName still finds its component.
    return this.getComponent(kind, namespace === undefined ? schema.targetNamespace : namespace, local);
  }

  /**
   * Returns an indexed component
   * @param {string} kind element, complexType or group
   * @param {string} namespace the component namespace
   * @param {string} name the local name
   * @returns {object} { node, schema }, undefined when not indexed
   */
  getComponent(kind, namespace, name) {
    // A schema without targetNamespace takes the namespace of the schema that includes it (chameleon include).
    return this.components.get(this.getKey(kind, namespace, name)) || this.components.get(this.getKey(kind, '', name));
  }

  /**
   * Tells whether xsd2jsonschema can be given an element's maxOccurs as written. It turns a repeated element of a
   * named type into a $ref the converter reduces to one occurrence; an unresolved type or ref is also left as it is.
   * @param {object} node the parsed element particle
   * @param {object} scope the node and its ancestors, each link with its tag when known
   * @param {object} schema the indexed schema of the node
   * @returns {boolean} true when maxOccurs can stay
   */
  keepsMaxOccurs(node, scope, schema) {
    let declaration = node,
      declarationScope = scope,
      declarationSchema = schema;
    if (node[this.parserPlaceholder + 'ref'] !== undefined) {
      const global = this.lookup('element', node[this.parserPlaceholder + 'ref'], scope, schema);
      if (!global) {
        return true;
      }
      declaration = global.node;
      declarationScope = { node: global.node };
      declarationSchema = global.schema;
    }
    if (declaration[this.parserPlaceholder + 'type'] === undefined) {
      return false;
    }
    const { namespace } = this.resolveQName(declaration[this.parserPlaceholder + 'type'], declarationScope,
        declarationSchema),
      component = this.getEnclosingComponent(scope, schema);
    // The plan repeats the members of a SOAP-encoded array, and a complex type drops a member left repeated.
    if (component && this.soapArrays.has(component.node)) {
      return false;
    }
    // The converter's recursion cut leaves the content of a recursive type unresolved, where a repeated $ref is
    // dropped but a single one is kept.
    return namespace !== XSD_NAMESPACE && !(component && this.isRecursive(component));
  }

  /**
   * Returns the global component (element, complex type or group) a node is declared in
   * @param {object} scope the node and its ancestors up to the schema tag, each link with its tag
   * @param {object} schema the indexed schema of the node
   * @returns {object} the indexed component, undefined when there is none
   */
  getEnclosingComponent(scope, schema) {
    let current = scope;
    while (current && current.parent && current.parent.parent) {
      current = current.parent;
    }
    if (!current || !current.parent || typeof current.tag !== 'string' ||
      !current.tag.startsWith(schema.prefixFilter)) {
      return undefined;
    }
    return this.components.get(this.getKey(current.tag.slice(schema.prefixFilter.length), schema.targetNamespace,
      current.node[this.parserPlaceholder + 'name']));
  }

  /**
   * Returns the indexed components a component refers to through element types and refs, group refs and bases
   * @param {object} component the indexed component
   * @returns {Array} the referenced components
   */
  getReferences(component) {
    const references = [],
      prefixFilter = component.schema.prefixFilter,
      visit = (node, tag, scope) => {
        const nodeScope = { node, parent: scope },
          add = (kind, attribute) => {
            const qName = node[this.parserPlaceholder + attribute],
              target = qName === undefined ? undefined : this.lookup(kind, qName, nodeScope, component.schema);
            if (target) {
              references.push(target);
            }
          };
        if (tag === 'element') {
          add('complexType', 'type');
          add('element', 'ref');
        }
        else if (tag === 'group') {
          add('group', 'ref');
        }
        else if (tag === 'extension' || tag === 'restriction') {
          add('complexType', 'base');
        }
        Object.keys(node).forEach((key) => {
          if (!key.startsWith(this.parserPlaceholder) && key.startsWith(prefixFilter)) {
            toArray(node[key]).forEach((child) => {
              if (child && typeof child === 'object') {
                visit(child, key.slice(prefixFilter.length), nodeScope);
              }
            });
          }
        });
      };
    visit(component.node, component.kind, undefined);
    return references;
  }

  /**
   * Tells whether a component takes part in a reference cycle, finding the strongly connected components of the
   * indexed components it reaches (Tarjan, iterative so that long reference chains cannot overflow the stack)
   * @param {object} start the indexed component
   * @returns {boolean} true when the component reaches itself
   */
  isRecursive(start) {
    if (this.recursive.has(start)) {
      return this.recursive.get(start);
    }
    const indexes = new Map(),
      lowLinks = new Map(),
      stack = [],
      onStack = new Set(),
      frames = [],
      open = (vertex) => {
        indexes.set(vertex, indexes.size);
        lowLinks.set(vertex, indexes.get(vertex));
        stack.push(vertex);
        onStack.add(vertex);
        frames.push({ vertex, edges: this.getReferences(vertex), next: 0 });
      };
    open(start);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.next < frame.edges.length) {
        const target = frame.edges[frame.next];
        frame.next += 1;
        if (!this.recursive.has(target)) {
          if (!indexes.has(target)) {
            open(target);
          }
          else if (onStack.has(target)) {
            lowLinks.set(frame.vertex, Math.min(lowLinks.get(frame.vertex), indexes.get(target)));
          }
        }
        continue;
      }
      frames.pop();
      if (frames.length > 0) {
        const parent = frames[frames.length - 1].vertex;
        lowLinks.set(parent, Math.min(lowLinks.get(parent), lowLinks.get(frame.vertex)));
      }
      if (lowLinks.get(frame.vertex) === indexes.get(frame.vertex)) {
        const members = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          members.push(member);
        } while (member !== frame.vertex);
        members.forEach((vertex) => {
          this.recursive.set(vertex, members.length > 1 || frame.edges.includes(frame.vertex));
        });
      }
    }
    return this.recursive.get(start);
  }

  /**
   * Returns the content model of a global element
   * @param {string} namespace the element namespace
   * @param {string} name the element local name
   * @returns {object} the model, null when the element has no particles
   */
  getElementModel(namespace, name) {
    const component = this.getComponent('element', namespace, name);
    return component ? this.getDeclarationModel(component.node, { node: component.node }, component.schema) : null;
  }

  /**
   * Returns the content model of a global complex type
   * @param {string} namespace the type namespace
   * @param {string} name the type local name
   * @returns {object} the model, null when the type has no particles
   */
  getComplexTypeModel(namespace, name) {
    const component = this.getComponent('complexType', namespace, name);
    return component ? this.getTypeModel(component.node, undefined, component.schema, new Set()) : null;
  }

  /**
   * Returns the content model of the type of an element declaration
   * @param {object} declaration the parsed element (global or local)
   * @param {object} scope the declaration and its ancestors
   * @param {object} schema the indexed schema of the declaration
   * @returns {object} the model, null when the type has no particles
   */
  getDeclarationModel(declaration, scope, schema) {
    const anonymousType = toArray(declaration[schema.prefixFilter + 'complexType'])[0],
      typeName = declaration[this.parserPlaceholder + 'type'];
    if (anonymousType && typeof anonymousType === 'object') {
      return this.getTypeModel(anonymousType, scope, schema, new Set());
    }
    if (typeName !== undefined) {
      const type = this.lookup('complexType', typeName, scope, schema);
      return type ? this.getTypeModel(type.node, undefined, type.schema, new Set()) : null;
    }
    return null;
  }

  /**
   * Returns the content model of the element a leaf of a model stands for
   * @param {object} leaf an element or group particle of a model
   * @returns {object} the model, null when there is none
   */
  getLeafModel(leaf) {
    if (leaf.kind === 'group') {
      return leaf.model;
    }
    const scope = { node: leaf.node, parent: leaf.scope },
      ref = leaf.node[this.parserPlaceholder + 'ref'];
    if (ref !== undefined) {
      const global = this.lookup('element', ref, scope, leaf.schema);
      return global ? this.getDeclarationModel(global.node, { node: global.node }, global.schema) : null;
    }
    return this.getDeclarationModel(leaf.node, scope, leaf.schema);
  }

  /**
   * Returns the content model of a complex type (named, anonymous or the content of a group)
   * @param {object} typeNode the parsed complexType or group
   * @param {object} scope the ancestors of the type node
   * @param {object} schema the indexed schema of the type
   * @param {Set} compiling the types being compiled, which cuts circular derivations
   * @returns {object} the model, null when the type has no particles
   */
  getTypeModel(typeNode, scope, schema, compiling) {
    if (this.models.has(typeNode)) {
      return this.models.get(typeNode);
    }
    if (compiling.has(typeNode)) {
      return null;
    }
    compiling.add(typeNode);
    const model = this.compileType(typeNode, { node: typeNode, parent: scope }, schema, compiling);
    compiling.delete(typeNode);
    this.models.set(typeNode, model);
    return model;
  }

  /**
   * Compiles the content model of a complex type
   * @param {object} typeNode the parsed complexType or group
   * @param {object} scope the type node and its ancestors
   * @param {object} schema the indexed schema of the type
   * @param {Set} compiling the types being compiled
   * @returns {object} the model, null when the type has no particles
   */
  compileType(typeNode, scope, schema, compiling) {
    const prefixFilter = schema.prefixFilter,
      complexContent = toArray(typeNode[prefixFilter + 'complexContent'])[0];
    if (complexContent && typeof complexContent === 'object') {
      const contentScope = { node: complexContent, parent: scope },
        extension = toArray(complexContent[prefixFilter + 'extension'])[0],
        restriction = toArray(complexContent[prefixFilter + 'restriction'])[0];
      if (extension && typeof extension === 'object') {
        const extensionScope = { node: extension, parent: contentScope },
          baseName = extension[this.parserPlaceholder + 'base'],
          base = baseName !== undefined ? this.lookup('complexType', baseName, extensionScope, schema) : undefined,
          items = [
            base ? this.getTypeModel(base.node, undefined, base.schema, compiling) : null,
            this.compileContent(extension, extensionScope, schema, compiling)
          ].filter(Boolean);
        return items.length > 0 ? { kind: 'sequence', copies: 1, items } : null;
      }
      return restriction && typeof restriction === 'object' ?
        this.compileContent(restriction, { node: restriction, parent: contentScope }, schema, compiling) :
        null;
    }
    if (typeNode[prefixFilter + 'simpleContent'] !== undefined) {
      return null;
    }
    return this.compileContent(typeNode, scope, schema, compiling);
  }

  /**
   * Compiles the particle that is the content of a type, an extension or a restriction
   * @param {object} node the parsed node holding the particle
   * @param {object} scope the node and its ancestors
   * @param {object} schema the indexed schema of the node
   * @param {Set} compiling the types being compiled
   * @returns {object} the model, null when there is no particle
   */
  compileContent(node, scope, schema, compiling) {
    const items = this.compileItems(node, scope, schema, compiling);
    if (items.length > 1) {
      return { kind: 'sequence', copies: 1, items };
    }
    return items.length === 1 ? items[0] : null;
  }

  /**
   * Compiles the particles directly under a node
   * @param {object} node the parsed node
   * @param {object} scope the node and its ancestors
   * @param {object} schema the indexed schema of the node
   * @param {Set} compiling the types being compiled
   * @param {boolean} inDocumentOrder true when the order of particles of different tags matters
   * @returns {Array} the particle models
   */
  compileItems(node, scope, schema, compiling, inDocumentOrder = false) {
    const items = [],
      prefixFilter = schema.prefixFilter,
      getTag = (key) => { return key.startsWith(prefixFilter) ? key.slice(prefixFilter.length) : undefined; },
      particleKeys = Object.keys(node).filter((key) => { return PARTICLE_TAGS.includes(getTag(key)); }),
      // The parsed object groups siblings by tag, so the copies of a repeated choice whose branches mix tags would
      // otherwise cycle through them out of schema order. Only then is the document order looked up.
      documentOrder = inDocumentOrder && particleKeys.length > 1 ? this.getChildTagOrder(node) : undefined,
      grouped = particleKeys.reduce((all, key) => {
        return all.concat(toArray(node[key]).map((particle) => { return { key, particle }; }));
      }, []),
      positions = {},
      ordered = Array.isArray(documentOrder) ?
        documentOrder.filter((key) => { return particleKeys.includes(key); }).map((key) => {
          positions[key] = (positions[key] || 0) + 1;
          return { key, particle: toArray(node[key])[positions[key] - 1] };
        }) :
        [],
      particles = ordered.length === grouped.length ? ordered : grouped;
    particles.forEach(({ key, particle }) => {
      const tag = getTag(key),
        child = particle && typeof particle === 'object' ? particle : {},
        copies = getCopies(child, this.parserPlaceholder),
        childScope = { node: child, parent: scope };
      if (tag === 'element') {
        const name = child[this.parserPlaceholder + 'ref'] || child[this.parserPlaceholder + 'name'];
        items.push({ kind: 'element', name: getQNameLocal(name), copies, node: child, scope, schema });
      }
      else if (tag === 'group') {
        const ref = child[this.parserPlaceholder + 'ref'],
          group = ref !== undefined ? this.lookup('group', ref, childScope, schema) : undefined;
        items.push({ kind: 'group', name: getQNameLocal(ref), copies,
          model: group ? this.getTypeModel(group.node, undefined, group.schema, compiling) : null });
      }
      else {
        items.push({ kind: tag === 'all' ? 'sequence' : tag, copies,
          items: this.compileItems(child, childScope, schema, compiling, tag === 'choice' && copies > 1) });
      }
    });
    return items;
  }
}

/**
 * Tells whether two lists of indexes are equal
 * @param {Array} first a list
 * @param {Array} second another list
 * @returns {boolean} true when they hold the same indexes in the same order
 */
function isSameList(first, second) {
  return first.length === second.length && first.every((index, position) => { return index === second[position]; });
}

/**
 * Tells whether a name comes back in a list after a different one
 * @param {Array} names the names
 * @returns {boolean} true when some name is not next to its previous occurrence
 */
function hasReturningName(names) {
  return names.some((name, position) => {
    return position > 0 && name !== names[position - 1] && names.indexOf(name) < position;
  });
}

/**
 * Attaches to Elements the order in which a sample writes their children, with the copies of every repeating
 * particle, as Element.childOccurrences (indexes into Element.children), and the fixed or default value of their
 * declaration, as Element.valueConstraint
 */
class OccurrencePlanner {

  /**
   * @param {ParticleIndex} index the content models
   */
  constructor(index) {
    this.index = index;
    this.visited = new Set();
    this.counts = new WeakMap();
  }

  /**
   * Plans an Element and, recursively, the children its model binds
   * @param {Element} element the element
   * @param {object} model the content model of its type
   * @param {Array} attributes the attribute declarations of its type, as getTypeAttributes returns them
   * @returns {undefined} nothing
   */
  plan(element, model, attributes = []) {
    if (!element || typeof element !== 'object' || this.visited.has(element)) {
      return;
    }
    this.visited.add(element);
    if (Array.isArray(element.children)) {
      this.bindAttributes(element.children, attributes);
    }
    if (!model || !Array.isArray(element.children) || element.children.length === 0) {
      return;
    }
    const children = element.children,
      leaves = new Map(),
      bound = this.bind(model, children, leaves),
      plain = children.map((child, index) => { return index; }).filter((index) => {
        return !isAttribute(children[index]);
      }),
      substitutes = this.getSubstitutes(children, leaves),
      superseding = new Set(substitutes.values()),
      substitute = (index) => { return substitutes.has(index) ? substitutes.get(index) : index; },
      occurrences = this.place(bound, plain, superseding).map(substitute);
    // Without a repeating particle the children are written as they always were. Without a plan a name that comes
    // back after another one collapses into one key, so such an order needs a plan even when it is the plain one.
    if (this.hasRepeats(bound) && (!isSameList(occurrences, plain.filter((index) => {
      return !superseding.has(index);
    }).map(substitute)) || hasReturningName(occurrences.map((index) => { return children[index].name; })))) {
      element.childOccurrences = occurrences;
    }
    leaves.forEach((leaf, index) => {
      // Binding is the only point where a child is known with its declaration, which gives its type and value.
      if (leaf.kind === 'element') {
        const scope = { node: leaf.node, parent: leaf.scope };
        this.setValueConstraint(children, substitute(index),
          this.index.getValueConstraint(leaf.node, scope, leaf.schema, 'element'));
        this.index.setElementType(children[substitute(index)],
          this.index.getDeclarationType(leaf.node, scope, leaf.schema));
      }
      this.plan(children[substitute(index)], this.index.getLeafModel(leaf), this.index.getLeafAttributes(leaf));
    });
  }

  /**
   * Gives each attribute child the value constraint of the declaration of its name and namespace, else of the first
   * one of its local name
   * @param {Array} children the Element children, changed in place
   * @param {Array} attributes the attribute declarations, as getTypeAttributes returns them
   * @returns {undefined} nothing
   */
  bindAttributes(children, attributes) {
    children.forEach((child, index) => {
      const written = child && isAttribute(child) ? generatePrefixedElementName(child).slice(1) : '',
        name = getQNameLocal(written),
        prefix = getQNamePrefix(written),
        namespace = prefix ? (child.nsPrefix === prefix && typeof child.namespace === 'string' ?
          child.namespace : undefined) : '',
        named = name ? attributes.filter((candidate) => { return candidate.name === name; }) : [],
        // The converter ignores form=, so a local attribute can be written in another form than it declares.
        declaration = named.find((candidate) => { return candidate.namespace === namespace; }) || named[0];
      if (declaration) {
        this.setValueConstraint(children, index, this.index.getValueConstraint(declaration.node,
          { node: declaration.node, parent: declaration.scope }, declaration.schema, 'attribute'));
      }
    });
  }

  /**
   * Gives a child a value constraint. The child is copied, as it can be shared with declarations that have none.
   * @param {Array} children the Element children, changed in place
   * @param {number} index the index of the child
   * @param {string} value the value, undefined when there is none
   * @returns {undefined} nothing
   */
  setValueConstraint(children, index, value) {
    const child = children[index];
    if (value !== undefined && child && typeof child === 'object' && child.valueConstraint !== value) {
      children[index] = { ...child, valueConstraint: value };
    }
  }

  /**
   * Binds every element leaf of a model to the first unclaimed child of the same local name (and namespace, for a
   * ref). Leaves a sample always writes bind first, the first branch of a choice written once next and its other
   * branches last, so that an alternative never takes the child of a later particle.
   * @param {object} model the model
   * @param {Array} children the Element children
   * @param {Map} leaves child index to the leaf that claimed it
   * @returns {object} the bound model: { index, copies } or { kind, copies, items }
   */
  bind(model, children, leaves) {
    const deferred = [],
      bound = this.bindParticle(model, children, leaves, { priority: 0, pass: 0, deferred, choiceClaimed: new Set() });
    [1, 2].forEach((pass) => {
      // Binding a deferred particle can defer more of them, which this loop then reaches.
      for (let position = 0; position < deferred.length; position++) {
        const { particle, placeholder, context } = deferred[position];
        if (context.priority === pass) {
          placeholder.items.push(this.bindParticle(particle, children, leaves, { ...context, pass }));
        }
      }
    });
    return bound;
  }

  /**
   * Binds a particle of a model, deferring the leaves of a lower binding priority than the current pass
   * @param {object} particle the model particle
   * @param {Array} children the Element children
   * @param {Map} leaves child index to the leaf that claimed it
   * @param {object} context { priority, pass, deferred, choiceClaimed, inRepeatedChoice, inRepeat }: priority 0
   *  always written, 1 first branch, 2 other branch; choiceClaimed the child indexes bound in a repeated choice;
   *  inRepeat true inside a particle written more than once
   * @returns {object} the bound particle, { index, copies, reused: true } for a child another leaf claimed
   */
  bindParticle(particle, children, leaves, context) {
    if (particle.kind === 'element' || particle.kind === 'group') {
      if (context.priority > context.pass) {
        const placeholder = { kind: 'sequence', copies: 1, items: [] };
        context.deferred.push({ particle, placeholder, context });
        return placeholder;
      }
      const matches = this.getChildMatcher(particle),
        ref = particle.kind === 'element' ? particle.node[this.index.parserPlaceholder + 'ref'] : undefined,
        // The converter names the child of a ref by the ref as written, but may give it another ref's namespace.
        named = ref === undefined ? -1 : children.findIndex((child, childIndex) => {
          return !leaves.has(childIndex) && !isAttribute(child) && child.name === ref;
        }),
        // A group ref is claimed by the wrapper element the converter writes for it, when there is one.
        unclaimed = named >= 0 || !particle.name ? named : children.findIndex((child, childIndex) => {
          return !leaves.has(childIndex) && matches(child);
        }),
        // The converter merges same-named sibling elements into one child, so a leaf in a repeated choice, a
        // repeating leaf or one sharing a repeated choice's child writes that child again.
        index = unclaimed >= 0 || !particle.name ? unclaimed : children.findIndex((child, childIndex) => {
          return leaves.has(childIndex) && matches(child) && (context.inRepeatedChoice || context.priority === 0 &&
            (context.inRepeat || particle.copies > 1 || context.choiceClaimed.has(childIndex)));
        });
      if (index >= 0) {
        if (unclaimed >= 0) {
          leaves.set(index, particle);
        }
        if (context.inRepeatedChoice) {
          context.choiceClaimed.add(index);
        }
        return unclaimed >= 0 ? { index, copies: particle.copies } : { index, copies: particle.copies, reused: true };
      }
      if (particle.kind === 'element' || !particle.model) {
        return { kind: 'sequence', copies: 1, items: [] };
      }
      return { kind: 'sequence', copies: particle.copies, items: [this.bindParticle(particle.model, children, leaves,
        particle.copies > 1 ? { ...context, inRepeat: true } : context)] };
    }
    const isChoice = particle.kind === 'choice',
      groupContext = particle.copies > 1 ? { ...context, inRepeat: true } : context;
    return { kind: particle.kind, copies: particle.copies, items: particle.items.map((item, position) => {
      let itemContext = groupContext;
      if (isChoice && particle.copies === 1) {
        itemContext = { ...groupContext, priority: Math.max(context.priority, position === 0 ? 1 : 2) };
      }
      else if (isChoice) {
        itemContext = { ...groupContext, inRepeatedChoice: true };
      }
      return this.bindParticle(item, children, leaves, itemContext);
    }) };
  }

  /**
   * Returns a test for the children an element or group ref leaf may bind: those of its local name and, for an
   * element ref, of the namespace it refers to
   * @param {object} leaf a leaf of a model
   * @returns {Function} tells whether an Element child matches
   */
  getChildMatcher(leaf) {
    const ref = leaf.kind === 'element' ? leaf.node[this.index.parserPlaceholder + 'ref'] : undefined,
      namespace = ref === undefined ? undefined :
        this.index.resolveQName(ref, { node: leaf.node, parent: leaf.scope }, leaf.schema).namespace;
    return (child) => {
      if (isAttribute(child) || getQNameLocal(child.name) !== leaf.name) {
        return false;
      }
      // The converter names the child of a ref to an element of a named type by the ref, with no namespace.
      return namespace === undefined || typeof child.namespace !== 'string' || child.namespace === namespace ||
        child.namespace === '' && getQNamePrefix(child.name) === getQNamePrefix(ref);
    };
  }

  /**
   * Finds the unclaimed children that redeclare a claimed one, as a restriction does with its base's elements.
   * Without a plan the last of them is the one written, where the first was, so a plan writes it there too.
   * @param {Array} children the Element children
   * @param {Map} leaves child index to the leaf that claimed it
   * @returns {Map} claimed child index to the index of the child written in its place
   */
  getSubstitutes(children, leaves) {
    const substitutes = new Map(),
      getKey = (child) => { return child.name + '|' + child.namespace; };
    children.forEach((child, index) => {
      if (isAttribute(child) || leaves.has(index)) {
        return;
      }
      let claimed = -1;
      leaves.forEach((leaf, claimedIndex) => {
        if (claimedIndex < index && claimedIndex > claimed && getKey(children[claimedIndex]) === getKey(child)) {
          claimed = claimedIndex;
        }
      });
      if (claimed >= 0) {
        substitutes.set(claimed, index);
      }
    });
    return substitutes;
  }

  /**
   * Tells whether a bound particle or one inside it is written more than once
   * @param {object} bound the bound particle
   * @returns {boolean} true when some particle has more than one copy
   */
  hasRepeats(bound) {
    return bound.copies > 1 || Array.isArray(bound.items) && bound.items.some((item) => {
      return this.hasRepeats(item);
    });
  }

  /**
   * Returns the smallest child index a bound particle covers
   * @param {object} bound the bound particle
   * @returns {number} the index, Infinity when it covers none
   */
  getFirstIndex(bound) {
    if (bound.index !== undefined) {
      return bound.index;
    }
    return bound.items.reduce((first, item) => { return Math.min(first, this.getFirstIndex(item)); }, Infinity);
  }

  /**
   * Returns the smallest child index a bound particle claimed itself, leaving out those it only writes again
   * @param {object} bound the bound particle
   * @returns {number} the index, Infinity when it claimed none
   */
  getClaimedIndex(bound) {
    if (bound.index !== undefined) {
      return bound.reused ? Infinity : bound.index;
    }
    return bound.items.reduce((first, item) => { return Math.min(first, this.getClaimedIndex(item)); }, Infinity);
  }

  /**
   * Groups bound particles by the first child each claimed. One that only writes again children others claimed has
   * no place of its own, so it follows the particle before it in schema order.
   * @param {Array} items the bound particles that cover a child, in schema order
   * @returns {Array} the groups as { anchor, items }, in schema order
   */
  getAnchors(items) {
    const groups = [];
    items.forEach((item) => {
      const anchor = this.getClaimedIndex(item);
      if (anchor === Infinity && groups.length > 0) {
        groups[groups.length - 1].items.push(item);
      }
      else {
        groups.push({ anchor: anchor === Infinity ? this.getFirstIndex(item) : anchor, items: [item] });
      }
    });
    return groups;
  }

  /**
   * Returns every child index a bound particle covers
   * @param {object} bound the bound particle
   * @returns {Array} the indexes
   */
  getIndexes(bound) {
    if (bound.index !== undefined) {
      return [bound.index];
    }
    return bound.items.reduce((indexes, item) => { return indexes.concat(this.getIndexes(item)); }, []);
  }

  /**
   * Appends a list to a list, leaving out the indexes the target already holds MAX_COPIES times
   * @param {Array} target the list, changed in place
   * @param {Array} list the list to append
   * @param {number} times how many times to append it
   * @returns {Array} the target
   */
  append(target, list, times = 1) {
    const counts = this.counts.get(target) || new Map();
    this.counts.set(target, counts);
    for (let time = 0, added = true; time < times && added; time++) {
      added = false;
      list.forEach((index) => {
        const count = counts.get(index) || 0;
        // Each copy is cut where it would exceed the cap, so a huge minOccurs neither hangs nor drops the plan.
        if (count < MAX_COPIES) {
          target.push(index);
          counts.set(index, count + 1);
          added = true;
        }
      });
    }
    return target;
  }

  /**
   * Returns the child indexes a bound particle writes, with its copies
   * @param {object} bound the bound particle
   * @returns {Array} the indexes in writing order
   */
  expand(bound) {
    if (bound.index !== undefined) {
      return this.append([], [bound.index], bound.copies);
    }
    const present = bound.items.filter((item) => { return this.getFirstIndex(item) !== Infinity; }),
      written = [];
    if (bound.kind === 'choice' && bound.copies > 1) {
      // Copy k shows branch k, so the copies show the alternatives in schema order. After MAX_COPIES rounds every
      // index is capped, so more copies would add nothing.
      for (let copy = 0; copy < Math.min(bound.copies, MAX_COPIES * present.length); copy++) {
        this.append(written, this.expand(present[copy % present.length]));
      }
      return written;
    }
    this.getAnchors(present).sort((a, b) => { return a.anchor - b.anchor; }).forEach((group) => {
      group.items.forEach((item) => { this.append(written, this.expand(item)); });
    });
    return bound.kind === 'choice' ? written : this.append([], written, bound.copies);
  }

  /**
   * Places the expansion of each top-level particle where the first child it claimed is, so children the model does
   * not explain keep their place and are never dropped
   * @param {object} bound the bound model
   * @param {Array} plain the element child indexes in their order
   * @param {Set} superseding the unclaimed children written in the place of a claimed one instead
   * @returns {Array} the child indexes in writing order
   */
  place(bound, plain, superseding) {
    const items = [],
      anchored = new Map(),
      covered = new Set(),
      written = [],
      flatten = (particle) => {
        if (particle.index === undefined && particle.kind === 'sequence' && particle.copies === 1) {
          particle.items.forEach(flatten);
        }
        else {
          items.push(particle);
        }
      };
    flatten(bound);
    items.forEach((item) => {
      this.getIndexes(item).forEach((index) => { covered.add(index); });
    });
    // Particles may share a child the converter merged, so several can start at the same one; they keep their order.
    this.getAnchors(items.filter((item) => { return this.getFirstIndex(item) !== Infinity; })).forEach((group) => {
      anchored.set(group.anchor, (anchored.get(group.anchor) || []).concat(group.items));
    });
    plain.forEach((index) => {
      if (anchored.has(index)) {
        anchored.get(index).forEach((item) => { this.append(written, this.expand(item)); });
      }
      else if (!covered.has(index) && !superseding.has(index)) {
        this.append(written, [index]);
      }
    });
    return written;
  }
}

module.exports = {
  ParticleIndex,
  OccurrencePlanner,
  getCopies
};
