/**
 * Merges a collection freshly generated from a WSDL into the collection a user already has.
 *
 * Inputs are {collection} definitions and are never mutated. Ids of matched nodes are kept and new nodes
 * have no id, as in syncV3Collection of @postman/asyncapi-to-postman. The options and what the definition
 * owns follow the spec-to-collection sync of the other specification types (OpenAPI, RAML).
 */
const {
    XMLParser,
    XMLValidator
  } = require('fast-xml-parser'),
  XMLBuilder = require('fast-xml-builder').default,
  COLLECTION_KIND = 'collection',
  SOAP_REQUEST_KIND = 'soap-request',
  HTTP_REQUEST_KIND = 'http-request',
  SPEC_OWNED_GROUP_KEYS = new Set(['$kind', 'name', 'description', 'items']),
  SPEC_OWNED_EXAMPLE_KEYS = new Set(['$kind', 'name', 'request', 'response']),
  REQUEST_KINDS = new Set([SOAP_REQUEST_KIND, HTTP_REQUEST_KIND]),
  DEFAULT_SYNC_OPTIONS = {
    syncExamples: false,
    deleteOrphanedRequests: false
  },
  XML_DECLARATION_PATTERN = /^\s*<\?xml[^>]*\?>\s*/,
  // The converter names an attachment <part>=<n>@postman (WS-I Attachments Profile R2933).
  GENERATED_CID_SUFFIX = /[=]\d+@postman$/,
  // Values are kept as text so a value such as 007 is not rewritten as 7.
  XML_PARSE_OPTIONS = {
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    cdataPropName: '__cdata',
    processEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true
  },
  XML_WRITE_OPTIONS = {
    ignoreAttributes: false,
    cdataPropName: '__cdata',
    format: true,
    suppressEmptyNode: true,
    suppressBooleanAttributes: false,
    processEntities: false
  };

/**
 * Deep copies a value so the inputs are never shared with the result
 * @param {*} value the value to copy
 * @returns {*} the copy
 */
function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

/**
 * Whether value is a plain object
 * @param {*} value the value to check
 * @returns {boolean} true for objects that are not arrays
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Sets key when value is defined, otherwise removes it, so the diff never sees a key holding undefined
 * @param {object} target the object to change
 * @param {string} key the key to set or remove
 * @param {*} value the value
 * @returns {undefined}
 */
function setOrDelete(target, key, value) {
  const isEmpty = value === undefined ||
    (Array.isArray(value) && value.length === 0) ||
    (isRecord(value) && Object.keys(value).length === 0);
  if (isEmpty) {
    delete target[key];
  }
  else {
    target[key] = value;
  }
}

/**
 * Keeps the structure of latest and the values of existing wherever both have the same key
 * This is the body merge of the OpenAPI sync: keys the definition dropped are removed, new keys are added.
 * @param {*} latest the value from the definition
 * @param {*} existing the value in the user's collection
 * @returns {*} the merged value
 */
function mergeValues(latest, existing) {
  if (!isRecord(latest) || !isRecord(existing) || Object.keys(existing).length === 0) {
    return clone(latest);
  }
  return Object.keys(latest).reduce((merged, key) => {
    const latestValue = latest[key],
      existingValue = existing[key];
    if (!Object.prototype.hasOwnProperty.call(existing, key)) {
      merged[key] = clone(latestValue);
    }
    else if (isRecord(latestValue) && isRecord(existingValue)) {
      merged[key] = mergeValues(latestValue, existingValue);
    }
    else if (isRecord(latestValue) && Object.keys(latestValue).length > 0) {
      merged[key] = clone(latestValue);
    }
    else {
      merged[key] = clone(existingValue);
    }
    return merged;
  }, {});
}

/**
 * Keeps the values the user typed into an XML body while taking its structure from the definition
 * When either side is not valid XML the definition wins, as the OpenAPI sync does for bodies it cannot parse.
 * @param {string} latestXML the body from the definition
 * @param {string} existingXML the body in the user's collection
 * @returns {string} the merged body
 */
function mergeXMLValues(latestXML, existingXML) {
  if (typeof latestXML !== 'string' || typeof existingXML !== 'string' || latestXML === existingXML ||
    existingXML.trim() === '') {
    return latestXML;
  }
  if (XMLValidator.validate(latestXML) !== true || XMLValidator.validate(existingXML) !== true) {
    return latestXML;
  }
  try {
    const parser = new XMLParser(XML_PARSE_OPTIONS),
      latestValues = parser.parse(latestXML),
      merged = mergeValues(latestValues, parser.parse(existingXML)),
      declaration = XML_DECLARATION_PATTERN.exec(latestXML),
      writer = new XMLBuilder({
        ...XML_WRITE_OPTIONS,
        indentBy: (/\n\t/).test(latestXML) ? '\t' : '  '
      });
    // Writing the XML again could change its formatting, so the definition's text is kept when no value differs.
    if (JSON.stringify(merged) === JSON.stringify(latestValues)) {
      return latestXML;
    }
    return (declaration ? declaration[0].trim() + '\n' : '') + writer.build(merged);
  }
  catch (error) {
    return latestXML;
  }
}

/**
 * Merges an http-request or http-example body; with syncExamples off the user's values are kept
 * @param {object} latestBody the body from the definition
 * @param {object} existingBody the body in the user's collection
 * @param {object} options the sync options
 * @returns {object} the merged body
 */
function mergeHTTPBody(latestBody, existingBody, options) {
  if (options.syncExamples || !isRecord(latestBody) || !isRecord(existingBody) ||
    latestBody.type !== existingBody.type) {
    return clone(latestBody);
  }
  if (latestBody.type === 'urlencoded' && Array.isArray(latestBody.content) && Array.isArray(existingBody.content)) {
    return {
      ...clone(latestBody),
      content: latestBody.content.map((param) => {
        const existingParam = existingBody.content.find((candidate) => { return candidate.key === param.key; });
        return existingParam ? { ...clone(param), value: existingParam.value } : clone(param);
      })
    };
  }
  return { ...clone(latestBody), content: mergeXMLValues(latestBody.content, existingBody.content) };
}

/**
 * Identifies the binding a request belongs to, so a SOAP 1.1 and a SOAP 1.2 operation with the same
 * name are never paired
 * @param {object} request a v3 request
 * @returns {string} the protocol key
 */
function getProtocolKey(request) {
  if (request.$kind === SOAP_REQUEST_KIND) {
    return `soap:${(request.settings && request.settings.soapVersion) || '1.1'}`;
  }
  return 'http';
}

/**
 * A second way to recognise a request whose name no longer matches, because the user renamed it or the
 * definition renamed the operation
 * @param {object} request a v3 request
 * @returns {string|undefined} the key, or undefined when the request has none
 */
function getFallbackKey(request) {
  if (request.$kind === SOAP_REQUEST_KIND) {
    return request.action || undefined;
  }
  return request.url ? `${request.method || ''} ${request.url}` : undefined;
}

/**
 * Upserts collection variables by key; secret values, and the values of placeholders the definition leaves empty,
 * are never replaced
 * @param {Array} latestVariables variables from the definition
 * @param {Array} existingVariables variables in the user's collection
 * @returns {Array|undefined} the merged variables
 */
function mergeVariables(latestVariables, existingVariables) {
  if (!Array.isArray(latestVariables) && !Array.isArray(existingVariables)) {
    return undefined;
  }
  const merged = clone(existingVariables || []);
  (latestVariables || []).forEach((latestVariable) => {
    const existingVariable = merged.find((variable) => { return variable.key === latestVariable.key; }),
      // The definition gives an empty value only to the placeholder of an address it does not know (a binding no
      // port references, or no wsdl:service), which the user fills in.
      keepsValue = existingVariable && (existingVariable.secret === true || latestVariable.value === '');
    if (!existingVariable) {
      merged.push(clone(latestVariable));
      return;
    }
    Object.keys(latestVariable).forEach((key) => {
      if (!(key === 'value' && keepsValue)) {
        existingVariable[key] = clone(latestVariable[key]);
      }
    });
  });
  return merged;
}

/**
 * Merges lists of objects paired by a key; unmatched existing entries are appended in their order
 * @param {Array} latestList entries from the definition
 * @param {Array} existingList entries in the user's collection
 * @param {function} getKey returns the pairing key of an entry, or undefined when it has none
 * @param {function} mergeEntry merges a latest entry with its existing counterpart
 * @returns {Array} the merged list
 */
function mergeListByKey(latestList, existingList, getKey, mergeEntry) {
  const latest = Array.isArray(latestList) ? latestList : [],
    existing = Array.isArray(existingList) ? existingList : [],
    consumed = new Array(existing.length).fill(false),
    result = latest.map((latestEntry) => {
      const key = getKey(latestEntry),
        index = key === undefined ? -1 : existing.findIndex((existingEntry, existingIndex) => {
          return !consumed[existingIndex] && getKey(existingEntry) === key;
        });
      if (index === -1) {
        return clone(latestEntry);
      }
      consumed[index] = true;
      return mergeEntry(latestEntry, existing[index]);
    });
  existing.forEach((existingEntry, index) => {
    if (!consumed[index]) {
      result.push(clone(existingEntry));
    }
  });
  return result;
}

/**
 * Returns the status code of an example's response
 * @param {object} example a v3 example
 * @returns {number|undefined} the status code
 */
function getStatusCode(example) {
  return example && example.response ? example.response.statusCode : undefined;
}

/**
 * Merges one example; the definition owns its name and shape, the user keeps the values unless syncExamples is on
 * @param {object} latest the example from the definition
 * @param {object} existing the example in the user's collection
 * @param {object} options the sync options
 * @returns {object} the merged example
 */
function mergeExample(latest, existing, options) {
  const merged = clone(latest),
    existingRequest = existing.request || {},
    existingResponse = existing.response || {};
  Object.keys(existing).forEach((key) => {
    if (!SPEC_OWNED_EXAMPLE_KEYS.has(key)) {
      merged[key] = clone(existing[key]);
    }
  });
  if (options.syncExamples) {
    return merged;
  }
  if (merged.request && merged.request.body) {
    merged.request.body = merged.$kind === 'http-example' ?
      mergeHTTPBody(latest.request.body, existingRequest.body, options) :
      { ...merged.request.body,
        content: mergeXMLValues(latest.request.body.content, (existingRequest.body || {}).content) };
  }
  if (merged.response.body && existingResponse.body) {
    merged.response.body.content = mergeXMLValues(latest.response.body.content, existingResponse.body.content);
  }
  return merged;
}

/**
 * Merges examples the way the OpenAPI sync merges responses: examples pair by status code in order, an
 * existing example whose status code the definition no longer has is removed, and extra examples with a
 * status code the definition still has are kept
 * @param {Array} latestExamples examples from the definition
 * @param {Array} existingExamples examples in the user's collection
 * @param {object} options the sync options
 * @returns {Array} the merged examples
 */
function mergeExamples(latestExamples, existingExamples, options) {
  const latest = Array.isArray(latestExamples) ? latestExamples : [],
    existing = Array.isArray(existingExamples) ? existingExamples : [],
    latestStatusCodes = new Set(latest.map(getStatusCode)),
    queuesByStatusCode = new Map(),
    consumed = new Set(),
    result = [];

  existing.forEach((example, index) => {
    const statusCode = getStatusCode(example);
    if (!queuesByStatusCode.has(statusCode)) {
      queuesByStatusCode.set(statusCode, []);
    }
    queuesByStatusCode.get(statusCode).push(index);
  });
  latest.forEach((latestExample) => {
    const queue = queuesByStatusCode.get(getStatusCode(latestExample)) || [],
      index = queue.shift();
    if (index === undefined) {
      result.push(clone(latestExample));
      return;
    }
    consumed.add(index);
    result.push(mergeExample(latestExample, existing[index], options));
  });
  existing.forEach((example, index) => {
    if (!consumed.has(index) && latestStatusCodes.has(getStatusCode(example))) {
      result.push(clone(example));
    }
  });
  return result;
}

/**
 * Merges SOAP attachment rows by Content-ID; the user keeps the file, the enabled state and the description
 * @param {Array} latestAttachments attachments from the definition
 * @param {Array} existingAttachments attachments in the user's request
 * @returns {Array} the merged attachments
 */
function mergeAttachments(latestAttachments, existingAttachments) {
  return mergeListByKey(latestAttachments, existingAttachments,
    // Rows pair by part: a <part>=<n>@postman row matches one of an older version that named it by the bare part
    // name, or by another position.
    (attachment) => { return attachment.cid ? String(attachment.cid).replace(GENERATED_CID_SUFFIX, '') : undefined; },
    (latestAttachment, existingAttachment) => {
      const merged = clone(existingAttachment);
      merged.cid = latestAttachment.cid;
      // A wildcard part has no content type in the definition, so a type the user chose is kept.
      if (latestAttachment.contentType) {
        merged.contentType = latestAttachment.contentType;
      }
      return merged;
    });
}

/**
 * Merges request headers by name; the definition decides which of its headers exist and the user keeps
 * their own headers, and their values unless syncExamples is on
 * @param {Array} latestHeaders headers from the definition
 * @param {Array} existingHeaders headers in the user's request
 * @param {object} options the sync options
 * @returns {Array} the merged headers
 */
function mergeHeaders(latestHeaders, existingHeaders, options) {
  return mergeListByKey(latestHeaders, existingHeaders,
    (header) => { return typeof header.key === 'string' ? header.key.toLowerCase() : undefined; },
    (latestHeader, existingHeader) => {
      return {
        ...clone(existingHeader),
        key: latestHeader.key,
        value: options.syncExamples ? latestHeader.value : existingHeader.value
      };
    });
}

/**
 * Applies what the definition owns on every request: the name, the description and the examples
 * @param {object} merged the request being built, a copy of the existing request
 * @param {object} latest the request from the definition
 * @param {object} existing the request in the user's collection
 * @param {object} options the sync options
 * @returns {undefined}
 */
function applySpecOwnedRequestFields(merged, latest, existing, options) {
  merged.$kind = latest.$kind;
  merged.name = latest.name;
  setOrDelete(merged, 'description', clone(latest.description));
  setOrDelete(merged, 'examples', mergeExamples(latest.examples, existing.examples, options));
}

/**
 * Merges a soap-request; the definition owns the name, description, endpoint, action, envelope shape,
 * SOAP version and examples, the user owns everything else
 * @param {object} latest the request from the definition
 * @param {object} existing the request in the user's collection
 * @param {object} options the sync options
 * @returns {object} the merged request
 */
function mergeSOAPRequest(latest, existing, options) {
  const merged = clone(existing),
    latestBody = latest.body || {},
    body = clone(existing.body) || {},
    settings = { ...clone(existing.settings) },
    latestSettings = latest.settings || {};

  applySpecOwnedRequestFields(merged, latest, existing, options);
  setOrDelete(merged, 'url', clone(latest.url));
  setOrDelete(merged, 'action', clone(latest.action));

  setOrDelete(body, 'content', options.syncExamples ?
    clone(latestBody.content) :
    mergeXMLValues(latestBody.content, body.content));
  setOrDelete(body, 'attachments', mergeAttachments(latestBody.attachments, body.attachments));
  setOrDelete(merged, 'body', body);

  setOrDelete(settings, 'soapVersion', clone(latestSettings.soapVersion));
  // Services often accept MTOM without declaring it, so a mode the user chose survives a definition without one.
  if (latestSettings.attachmentMode) {
    settings.attachmentMode = latestSettings.attachmentMode;
  }
  setOrDelete(merged, 'settings', settings);

  if (!('auth' in existing)) {
    setOrDelete(merged, 'auth', clone(latest.auth));
  }
  return merged;
}

/**
 * Merges an http-request; the definition owns the name, description, method, url, body shape, its declared
 * headers and the examples, the user owns everything else
 * @param {object} latest the request from the definition
 * @param {object} existing the request in the user's collection
 * @param {object} options the sync options
 * @returns {object} the merged request
 */
function mergeHTTPRequest(latest, existing, options) {
  const merged = clone(existing);
  applySpecOwnedRequestFields(merged, latest, existing, options);
  setOrDelete(merged, 'method', clone(latest.method));
  setOrDelete(merged, 'url', clone(latest.url));
  setOrDelete(merged, 'body', mergeHTTPBody(latest.body, existing.body, options));
  setOrDelete(merged, 'headers', mergeHeaders(latest.headers, existing.headers, options));
  return merged;
}

/**
 * Whether a folder is the folder of a port qualified by its service, <service>.<port>, as the Port/Endpoint folder
 * strategy writes it: every request in it uses the {{<service>.<port>BaseUrl}} variable
 * @param {object} folder a v3 folder from the definition
 * @returns {boolean} true for such a folder
 */
function isPortFolder(folder) {
  const items = Array.isArray(folder.items) ? folder.items : [];
  return typeof folder.name === 'string' && folder.name.includes('.') && items.length > 0 &&
    items.every((item) => {
      return typeof item.url === 'string' && item.url.startsWith(`{{${folder.name}BaseUrl}}`);
    });
}

/**
 * Pairs each latest item with an existing one. Folders pair by name, then a <service>.<port> folder with a <port>
 * one. Requests pair by name within the
 * same protocol, then any still unpaired pair by SOAP action (or method and url) when that key is unique
 * on both sides, so a request whose name changed on either side is still recognised. SOAP requests still
 * unpaired then pair across SOAP versions by name, then by an action unique among all SOAP requests of both sides.
 * @param {Array} latestItems items from the definition
 * @param {Array} existingItems items in the user's collection
 * @returns {object} {matches, consumed}: each latest item's existing index or -1, and which existing items matched
 */
function pairItems(latestItems, existingItems) {
  const consumed = new Array(existingItems.length).fill(false),
    matches = new Array(latestItems.length).fill(-1),
    claim = (latestIndex, predicate) => {
      const index = existingItems.findIndex((existingItem, existingIndex) => {
        return !consumed[existingIndex] && existingItem.$kind === latestItems[latestIndex].$kind &&
          predicate(existingItem);
      });
      if (index !== -1) {
        consumed[index] = true;
        matches[latestIndex] = index;
      }
    },
    countFallbackKeys = (items, isCandidate, getScope = getProtocolKey) => {
      return items.reduce((counts, item, index) => {
        const key = REQUEST_KINDS.has(item.$kind) && isCandidate(index) && getFallbackKey(item);
        if (key) {
          const countKey = `${getScope(item)}|${key}`;
          counts[countKey] = (counts[countKey] || 0) + 1;
        }
        return counts;
      }, {});
    },
    // A binding whose SOAP version changed (e.g. a WSDL 2.0 binding without wsoap:version, now 1.2) is still the
    // same request; this runs after the same-version passes so each version of a dual binding keeps its own.
    pairAcrossSOAPVersions = () => {
      const isUnpairedSOAP = (item, unpaired) => { return item.$kind === SOAP_REQUEST_KIND && unpaired; },
        anyVersion = () => { return SOAP_REQUEST_KIND; };
      let latestActions, existingActions;
      latestItems.forEach((latestItem, latestIndex) => {
        if (isUnpairedSOAP(latestItem, matches[latestIndex] === -1)) {
          claim(latestIndex, (existingItem) => { return existingItem.name === latestItem.name; });
        }
      });
      // Counted over every SOAP request, paired or not: an action a 1.1 and a 1.2 binding share, or a user's copy
      // repeats, tells no request apart across versions.
      latestActions = countFallbackKeys(latestItems, (index) => { return isUnpairedSOAP(latestItems[index], true); },
        anyVersion);
      existingActions = countFallbackKeys(existingItems, (index) => {
        return isUnpairedSOAP(existingItems[index], true);
      }, anyVersion);
      latestItems.forEach((latestItem, latestIndex) => {
        const key = isUnpairedSOAP(latestItem, matches[latestIndex] === -1) && getFallbackKey(latestItem),
          countKey = key && `${SOAP_REQUEST_KIND}|${key}`;
        if (countKey && latestActions[countKey] === 1 && existingActions[countKey] === 1) {
          claim(latestIndex, (existingItem) => { return getFallbackKey(existingItem) === key; });
        }
      });
    };
  let latestCounts, existingCounts;

  latestItems.forEach((latestItem, latestIndex) => {
    if (latestItem.$kind === COLLECTION_KIND) {
      claim(latestIndex, (existingItem) => { return existingItem.name === latestItem.name; });
    }
    else if (REQUEST_KINDS.has(latestItem.$kind)) {
      claim(latestIndex, (existingItem) => {
        return existingItem.name === latestItem.name && getProtocolKey(existingItem) === getProtocolKey(latestItem);
      });
    }
  });
  // A port folder is named <service>.<port> once another service has a port of that name; before that, the
  // folder of the first such port, in document order, was named <port>. A port folder's requests use its variable.
  latestItems.forEach((latestItem, latestIndex) => {
    if (latestItem.$kind === COLLECTION_KIND && matches[latestIndex] === -1 && isPortFolder(latestItem)) {
      claim(latestIndex, (existingItem) => {
        return latestItem.name.endsWith(`.${existingItem.name}`);
      });
    }
  });

  latestCounts = countFallbackKeys(latestItems, (index) => { return matches[index] === -1; });
  existingCounts = countFallbackKeys(existingItems, (index) => { return !consumed[index]; });
  latestItems.forEach((latestItem, latestIndex) => {
    const key = matches[latestIndex] === -1 && REQUEST_KINDS.has(latestItem.$kind) && getFallbackKey(latestItem),
      countKey = key && `${getProtocolKey(latestItem)}|${key}`;
    if (countKey && latestCounts[countKey] === 1 && existingCounts[countKey] === 1) {
      claim(latestIndex, (existingItem) => {
        return getProtocolKey(existingItem) === getProtocolKey(latestItem) && getFallbackKey(existingItem) === key;
      });
    }
  });
  pairAcrossSOAPVersions();
  return { matches, consumed };
}

/**
 * Writes a URL with its leading {{...}} variable replaced by the variable's value and its scheme and host in lower
 * case (RFC 3986 section 6.2.2.1), so URLs written with a variable and with the address compare equal
 * @param {string} url the URL
 * @param {Array} variables the collection variables
 * @returns {string|undefined} the URL, undefined when it is not a string
 */
function normaliseURL(url, variables) {
  if (typeof url !== 'string') {
    return undefined;
  }
  const resolved = url.replace(/^\{\{([^}]+)\}\}/, (written, key) => {
      const variable = (variables || []).find((candidate) => { return candidate.key === key; });
      return variable && typeof variable.value === 'string' && variable.value !== '' ? variable.value : written;
    }),
    match = (/^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)(.*)$/i).exec(resolved);
  return match ? match[1].toLowerCase() + match[2] : resolved;
}

/**
 * Whether two request URLs address the same endpoint: the same leading {{...}} base URL variable, or the same URL
 * once variables are resolved
 * @param {string} latestUrl the URL from the definition
 * @param {string} existingUrl the URL in the user's collection
 * @param {object} options the sync options, with the variables of both collections
 * @returns {boolean} true when both name the same endpoint
 */
function isSameEndpoint(latestUrl, existingUrl, options) {
  const baseOf = (url) => {
      const match = typeof url === 'string' ? (/^\{\{[^}]+\}\}/).exec(url) : null;
      return match ? match[0] : undefined;
    },
    latest = normaliseURL(latestUrl, options.latestVariables);
  return baseOf(latestUrl) !== undefined && baseOf(latestUrl) === baseOf(existingUrl) ||
    latest !== undefined && latest === normaliseURL(existingUrl, options.existingVariables);
}

/**
 * Moves root requests of a collection without folders into the new folders whose requests they pair with
 * A binding with a single port had its requests at the root, as the only folder is flattened; once a second port
 * of the binding appears, each port gets a folder, and the requests the user edited belong to the folder of the port
 * their URL names. A request pairs by name within its protocol, or by an action unique among the requests at that
 * level and in the folder; it goes to the folder whose port its URL names, else, paired by name, to the first new
 * folder. Requests the user added stay.
 * @param {Array} latest items from the definition
 * @param {Array} existing items in the user's collection
 * @param {Array} matches each latest item's existing index or -1, see pairItems
 * @param {Array} consumed which existing items matched, updated with the adopted ones
 * @param {object} options the sync options, with the variables of both collections
 * @returns {Map} the existing requests adopted by each new folder, by latest index
 */
function adoptLooseRequests(latest, existing, matches, consumed, options) {
  const adopted = new Map(),
    newFolders = latest.map((latestItem, index) => { return index; }).filter((index) => {
      return latest[index].$kind === COLLECTION_KIND && matches[index] === -1;
    }),
    countActions = (items) => {
      return items.reduce((counts, item) => {
        const key = REQUEST_KINDS.has(item.$kind) && getFallbackKey(item);
        if (key) {
          counts[`${getProtocolKey(item)}|${key}`] = (counts[`${getProtocolKey(item)}|${key}`] || 0) + 1;
        }
        return counts;
      }, {});
    },
    existingActions = countActions(existing),
    claimed = new Set();
  if (newFolders.length === 0 || existing.some((item) => { return item.$kind === COLLECTION_KIND; })) {
    return adopted;
  }
  existing.forEach((existingItem, existingIndex) => {
    if (consumed[existingIndex] || !REQUEST_KINDS.has(existingItem.$kind)) {
      return;
    }
    const protocolKey = getProtocolKey(existingItem),
      fallbackKey = getFallbackKey(existingItem),
      candidates = newFolders.map((folderIndex) => {
        const items = Array.isArray(latest[folderIndex].items) ? latest[folderIndex].items : [],
          folderActions = countActions(items),
          isFree = (item, position) => {
            return !claimed.has(`${folderIndex}|${position}`) && item.$kind === existingItem.$kind &&
              getProtocolKey(item) === protocolKey;
          },
          byName = items.findIndex((item, position) => {
            return isFree(item, position) && item.name === existingItem.name;
          }),
          byAction = fallbackKey && existingActions[`${protocolKey}|${fallbackKey}`] === 1 &&
            folderActions[`${protocolKey}|${fallbackKey}`] === 1 ? items.findIndex((item, position) => {
              return isFree(item, position) && getFallbackKey(item) === fallbackKey;
            }) : -1,
          position = byName !== -1 ? byName : byAction;
        return position === -1 ? undefined : { folderIndex, position, byName: byName !== -1,
          sameEndpoint: isSameEndpoint(items[position].url, existingItem.url, options) };
      }).filter(Boolean),
      // The flattened requests were those of the binding's first port, so only its folder takes one by name alone.
      chosen = candidates.find((candidate) => { return candidate.sameEndpoint; }) ||
        candidates.find((candidate) => { return candidate.byName && candidate.folderIndex === newFolders[0]; });
    if (chosen) {
      claimed.add(`${chosen.folderIndex}|${chosen.position}`);
      consumed[existingIndex] = true;
      adopted.set(chosen.folderIndex, (adopted.get(chosen.folderIndex) || []).concat([existingItem]));
    }
  });
  // A request the folder's own pairing would not match stays where it was.
  adopted.forEach((requests, folderIndex) => {
    const paired = pairItems(latest[folderIndex].items || [], requests).consumed,
      kept = requests.filter((request, position) => { return paired[position]; });
    requests.forEach((request, position) => {
      if (!paired[position]) {
        consumed[existing.indexOf(request)] = false;
      }
    });
    if (kept.length > 0) {
      adopted.set(folderIndex, kept);
    }
    else {
      adopted.delete(folderIndex);
    }
  });
  return adopted;
}

/**
 * Merges the children of a collection or folder; unmatched existing items are appended in their order,
 * or removed when deleteOrphanedRequests is on
 * @param {Array} latestItems items from the definition
 * @param {Array} existingItems items in the user's collection
 * @param {object} options the sync options
 * @returns {Array} the merged items
 */
function mergeItems(latestItems, existingItems, options) {
  const latest = Array.isArray(latestItems) ? latestItems : [],
    existing = Array.isArray(existingItems) ? existingItems : [],
    { matches, consumed } = pairItems(latest, existing),
    adopted = adoptLooseRequests(latest, existing, matches, consumed, options),
    result = latest.map((latestItem, index) => {
      if (adopted.has(index)) {
        // eslint-disable-next-line no-use-before-define
        return mergeGroup(latestItem, { items: adopted.get(index) }, false, options);
      }
      if (matches[index] === -1) {
        return clone(latestItem);
      }
      const existingItem = existing[matches[index]];
      if (latestItem.$kind === COLLECTION_KIND) {
        // eslint-disable-next-line no-use-before-define
        return mergeGroup(latestItem, existingItem, false, options);
      }
      return latestItem.$kind === SOAP_REQUEST_KIND ?
        mergeSOAPRequest(latestItem, existingItem, options) :
        mergeHTTPRequest(latestItem, existingItem, options);
    });
  if (!options.deleteOrphanedRequests) {
    existing.forEach((existingItem, index) => {
      if (!consumed[index]) {
        result.push(clone(existingItem));
      }
    });
  }
  return result;
}

/**
 * Merges a collection root or a folder; the root keeps the user's name and its variables are upserted
 * @param {object} latest the group from the definition
 * @param {object} existing the group in the user's collection
 * @param {boolean} isRoot whether the group is the collection root
 * @param {object} options the sync options
 * @returns {object} the merged group
 */
function mergeGroup(latest, existing, isRoot, options) {
  const merged = clone(latest);
  Object.keys(existing).forEach((key) => {
    if (!SPEC_OWNED_GROUP_KEYS.has(key) && !(isRoot && key === 'variables')) {
      merged[key] = clone(existing[key]);
    }
  });
  if (isRoot) {
    if (typeof existing.name === 'string') {
      merged.name = existing.name;
    }
    setOrDelete(merged, 'variables', mergeVariables(latest.variables, existing.variables));
  }
  merged.items = mergeItems(latest.items, existing.items, options);
  return merged;
}

/**
 * Merges the collection generated from the latest WSDL into the user's existing collection
 * @param {object} latest {collection} generated with requestType SOAP
 * @param {object} existing {collection} the user's collection, as exported with ids
 * @param {object} [options] the sync options
 * @param {boolean} [options.syncExamples=false] when true the definition's sample values replace the values
 * in the user's bodies, headers and examples; when false the user's values are kept wherever the shape matches
 * @param {boolean} [options.deleteOrphanedRequests=false] when true requests and folders the definition no
 * longer has are removed; when false they are kept
 * @returns {object} {collection} the merged collection, ready to diff against existing
 */
function syncV3Collection(latest, existing, options = {}) {
  const syncOptions = { ...DEFAULT_SYNC_OPTIONS, ...options },
    latestCollection = latest && latest.collection,
    existingCollection = existing && existing.collection;
  if (!isRecord(latestCollection)) {
    return clone(latest);
  }
  if (!isRecord(existingCollection)) {
    return { collection: clone(latestCollection) };
  }
  // The variables tell which port a request's URL names when it is written with the address.
  return { collection: mergeGroup(latestCollection, existingCollection, true, { ...syncOptions,
    latestVariables: latestCollection.variables, existingVariables: existingCollection.variables }) };
}

module.exports = {
  syncV3Collection,
  DEFAULT_SYNC_OPTIONS
};
