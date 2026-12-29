const fs = require('fs'),
  path = require('path'),
  { XMLValidator } = require('fast-xml-parser'),
  libxmljs = require('libxmljs2'),
  {
    SchemaPack
  } = require('../../../lib/SchemaPack'),
  DATA_DIR = path.join(__dirname, '../../data/generationFixes'),
  CORPUS_DIR = path.join(DATA_DIR, 'corpus'),
  REPROS_DIR = path.join(DATA_DIR, 'repros'),
  // The Postman app converts with these options, so the fixes are tested with them.
  APP_OPTIONS = { requestType: 'SOAP', resolveRemoteRefs: false, folderStrategy: 'Port/Endpoint' },
  SERVICE_PATTERN = /<(?:[A-Za-z_][\w.-]*:)?service[\s/>]/;

/**
 * Reads every WSDL/XSD file under a folder as folder input, keeping the root file and dropping the other files
 * that define a service, as the Postman app does
 * @param {string} folder absolute folder path
 * @param {string} rootFileName the root WSDL file name
 * @returns {Array} folder input data
 */
function readFolder(folder, rootFileName) {
  const files = [],
    walk = (dir) => {
      fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const filePath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(filePath);
        }
        else if ((/\.(wsdl|xsd)$/i).test(entry.name)) {
          files.push({ fileName: '/' + path.relative(folder, filePath).split(path.sep).join('/'),
            content: fs.readFileSync(filePath, 'utf8') });
        }
      });
    };
  walk(folder);
  return files.filter((file) => {
    return path.basename(file.fileName) === rootFileName ||
      !SERVICE_PATTERN.test(file.content.replace(/<!--[\s\S]*?-->/g, ''));
  });
}

/**
 * Converts folder input like the Postman app: mergeAndValidate, then convert
 * @param {Array} data folder input [{fileName, content}]
 * @param {object} options conversion options, merged over the app options
 * @returns {Promise<object>} { status, result } where status is the validation result and result the conversion
 *  result (undefined when validation fails)
 */
function convertFolder(data, options = {}) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data, origin: 'desktop' }, { ...APP_OPTIONS, ...options });
    schemaPack.mergeAndValidate((mergeError, status) => {
      if (mergeError) {
        return reject(mergeError);
      }
      if (!status.result) {
        return resolve({ status });
      }
      schemaPack.convert((convertError, result) => {
        if (convertError) {
          return reject(convertError);
        }
        resolve({ status, result });
      });
    });
  });
}

/**
 * Converts one WSDL document as a single-file folder input
 * @param {string} content the WSDL text
 * @param {object} options conversion options, merged over the app options
 * @returns {Promise<object>} see convertFolder
 */
function convertWsdl(content, options = {}) {
  return convertFolder([{ fileName: '/service.wsdl', content }], options);
}

/**
 * Converts a file of the fixture corpus (test/data/generationFixes/corpus)
 * @param {string} relativePath path inside the corpus, a .wsdl file or a folder
 * @param {object} options conversion options; rootFileName selects the root of a folder
 * @returns {Promise<object>} see convertFolder
 */
function convertCorpus(relativePath, options = {}) {
  const fullPath = path.join(CORPUS_DIR, relativePath),
    { rootFileName, ...conversionOptions } = options;
  if (fs.statSync(fullPath).isDirectory()) {
    return convertFolder(readFolder(fullPath, rootFileName || 'root.wsdl'), conversionOptions);
  }
  return convertWsdl(fs.readFileSync(fullPath, 'utf8'), conversionOptions);
}

/**
 * Reads a minimal reproduction from test/data/generationFixes/repros
 * @param {string} fileName the repro file name, e.g. 'i4.wsdl'
 * @returns {string} the WSDL text
 */
function readRepro(fileName) {
  return fs.readFileSync(path.join(REPROS_DIR, fileName), 'utf8');
}

/**
 * Returns the collection of a conversion result, v3 (SOAP mode) or v2.1 (HTTP mode)
 * @param {object} result the conversion result
 * @returns {object} the collection definition
 */
function getCollection(result) {
  const output = result.output.find((entry) => { return entry.type === 'collection'; }).data;
  return output.collection || output;
}

/**
 * Returns every request of a collection, whatever its folder, for v3 (items) and v2.1 (item)
 * @param {object} group the collection or a folder
 * @returns {Array} the requests
 */
function getRequests(group) {
  const children = group.items || group.item || [];
  return children.reduce((requests, child) => {
    const isFolder = child.$kind === 'collection' || (Array.isArray(child.item) && !child.request);
    return requests.concat(isFolder ? getRequests(child) : [child]);
  }, []);
}

/**
 * Returns the URL of a v3 or v2.1 request as written, e.g. {{ProdBaseUrl}}/ws/ping
 * @param {object} request the request item
 * @returns {string} the URL, undefined when the request has none
 */
function getRequestUrl(request) {
  if (request.$kind) {
    return request.url;
  }
  const url = request.request && request.request.url;
  if (!url || typeof url === 'string') {
    return url || undefined;
  }
  return url.raw || (url.host || []).join('.') + (url.path || []).map((segment) => { return '/' + segment; }).join('');
}

/**
 * Describes the variables, folders and requests of a v3 or v2.1 collection
 * @param {object} collection the collection
 * @returns {object} { variables: [{ key, value }], items: [{ folder, requests: [[name, url]] }, or [name, url]] }
 */
function getLayout(collection) {
  const describe = (item) => {
    const isFolder = item.$kind === 'collection' || (Array.isArray(item.item) && !item.request);
    return isFolder ?
      { folder: item.name, requests: (item.items || item.item).map(describe) } :
      [item.name, getRequestUrl(item)];
  };
  return {
    variables: (collection.variables || collection.variable || []).map((variable) => {
      return { key: variable.key, value: variable.value };
    }),
    items: (collection.items || collection.item || []).map(describe)
  };
}

/**
 * Returns the request body text of a v3 or v2.1 request
 * @param {object} request the request item
 * @returns {string} the body, or undefined
 */
function getRequestBody(request) {
  if (request.$kind) {
    return request.body ? request.body.content : undefined;
  }
  return request.request && request.request.body ? request.request.body.raw : undefined;
}

/**
 * Returns the response examples of a v3 or v2.1 request as [{ name, body, statusCode }]
 * @param {object} request the request item
 * @returns {Array} the examples
 */
function getExamples(request) {
  if (request.$kind) {
    return (request.examples || []).map((example) => {
      return { name: example.name, statusCode: example.response.statusCode,
        body: example.response.body ? example.response.body.content : undefined, raw: example };
    });
  }
  return (request.response || []).map((example) => {
    return { name: example.name, statusCode: example.code, body: example.body, raw: example };
  });
}

/**
 * Returns every request and example body of a collection
 * @param {object} collection the collection
 * @returns {Array} the bodies, undefined entries removed
 */
function getAllBodies(collection) {
  return getRequests(collection).reduce((bodies, request) => {
    return bodies.concat([getRequestBody(request)], getExamples(request).map((example) => { return example.body; }));
  }, []).filter((body) => { return body !== undefined; });
}

/**
 * Builds a document/literal WSDL around schema content, with one operation per root element whose input and output
 * are that element
 * @param {string} schemaContent the children of the xsd:schema (targetNamespace urn:ex, tns prefix)
 * @param {Array} elementNames the root element names, which also name the operations
 * @returns {string} the WSDL text
 */
function buildWsdl(schemaContent, elementNames = ['Root']) {
  const messages = elementNames.map((name) => {
      return `<wsdl:message name="${name}Message"><wsdl:part name="p" element="tns:${name}"/></wsdl:message>`;
    }).join('\n  '),
    operations = elementNames.map((name) => {
      return `<wsdl:operation name="${name}"><wsdl:input message="tns:${name}Message"/>` +
        `<wsdl:output message="tns:${name}Message"/></wsdl:operation>`;
    }).join('\n    '),
    bindingOperations = elementNames.map((name) => {
      return `<wsdl:operation name="${name}"><soap:operation soapAction="urn:ex/${name}"/>` +
        '<wsdl:input><soap:body use="literal"/></wsdl:input><wsdl:output><soap:body use="literal"/></wsdl:output>' +
        '</wsdl:operation>';
    }).join('\n    ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
  xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:ex" targetNamespace="urn:ex">
  <wsdl:types>
    <xsd:schema targetNamespace="urn:ex" elementFormDefault="qualified">
      ${schemaContent}
    </xsd:schema>
  </wsdl:types>
  ${messages}
  <wsdl:portType name="PT">
    ${operations}
  </wsdl:portType>
  <wsdl:binding name="B" type="tns:PT">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    ${bindingOperations}
  </wsdl:binding>
  <wsdl:service name="S">
    <wsdl:port name="P" binding="tns:B"><soap:address location="http://h/p"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>`;
}

/**
 * Returns the content of the Body element of a SOAP 1.1 or 1.2 envelope, as written (indented)
 * @param {string} envelope the envelope text
 * @returns {string} the Body content without its first and last line breaks, undefined when there is no Body
 */
function getBodyContent(envelope) {
  const match = (/<([\w.-]+):Body>\n([\s\S]*?)\n\s*<\/\1:Body>/).exec(envelope || '');
  return match ? match[2] : undefined;
}

/**
 * Tells whether a text is a well-formed XML document
 * @param {string} xml the text
 * @returns {boolean} true when well-formed
 */
function isWellFormed(xml) {
  return XMLValidator.validate(xml) === true;
}

/**
 * Tells whether a text is a namespace-well-formed XML document: well-formed, with every prefix it uses declared
 * in scope (Namespaces in XML 1.0, section 5)
 * @param {string} xml the text
 * @returns {boolean} true when namespace-well-formed
 */
function isNamespaceWellFormed(xml) {
  try {
    // libxmljs2 reports an undeclared prefix as a non-fatal error of the parsed document.
    return libxmljs.parseXml(xml).errors.length === 0;
  }
  catch (error) {
    return false;
  }
}

/**
 * Converts folder input in HTTP mode and validates the generated requests and response examples against it
 * @param {Array} data folder input [{fileName, content}]
 * @returns {Promise<object>} { endpoints: [{ name, endpoint, mismatches, responses }] with the mismatch reasons of
 *  each matched request and of its responses, missing: the endpoints reported missing }
 */
function validateConversion(data) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data }, { requestType: 'HTTP' });
    schemaPack.mergeAndValidate((mergeError) => {
      if (mergeError) {
        return reject(mergeError);
      }
      schemaPack.convert((convertError, conversion) => {
        if (convertError) {
          return reject(convertError);
        }
        const items = getRequests(getCollection(conversion));
        schemaPack.validateTransaction(items, (error, result) => {
          if (error) {
            return reject(error);
          }
          resolve({
            endpoints: items.map((item) => {
              const endpoint = result.requests[item.id].endpoints[0],
                reasons = (mismatches) => { return mismatches.map((mismatch) => { return mismatch.reason; }); };
              return endpoint ? {
                name: item.name,
                endpoint: endpoint.endpoint,
                mismatches: reasons(endpoint.mismatches),
                responses: Object.values(endpoint.responses).map((response) => { return reasons(response.mismatches); })
              } : { name: item.name };
            }),
            missing: result.missingEndpoints.map((endpoint) => { return endpoint.endpoint; })
          });
        });
      });
    });
  });
}

/**
 * Lists every corpus fixture and repro as { name, convert(options) }
 * @returns {Array} the cases
 */
function getAllCases() {
  const cases = [],
    addFile = (name, filePath) => {
      cases.push({ name, convert: (options) => { return convertWsdl(fs.readFileSync(filePath, 'utf8'), options); } });
    },
    addFolder = (name, folder, rootFileName) => {
      cases.push({ name, convert: (options) => { return convertFolder(readFolder(folder, rootFileName), options); } });
    };
  [CORPUS_DIR, path.join(CORPUS_DIR, 'wsdl20')].forEach((dir) => {
    fs.readdirSync(dir).filter((file) => { return file.endsWith('.wsdl'); }).forEach((file) => {
      addFile(path.relative(path.dirname(CORPUS_DIR), path.join(dir, file)), path.join(dir, file));
    });
  });
  addFolder('corpus/imports', path.join(CORPUS_DIR, 'imports'), 'root.wsdl');
  addFolder('corpus/wcf', path.join(CORPUS_DIR, 'wcf'), 'tempuri.org.wsdl');
  addFolder('corpus/wsdl20/imports', path.join(CORPUS_DIR, 'wsdl20/imports'), 'root.wsdl');
  fs.readdirSync(REPROS_DIR).forEach((file) => {
    const filePath = path.join(REPROS_DIR, file);
    fs.statSync(filePath).isDirectory() ?
      addFolder('repros/' + file, filePath, 'root.wsdl') :
      addFile('repros/' + file, filePath);
  });
  return cases;
}

module.exports = {
  APP_OPTIONS,
  CORPUS_DIR,
  REPROS_DIR,
  convertFolder,
  convertWsdl,
  convertCorpus,
  readFolder,
  readRepro,
  getCollection,
  getRequests,
  getRequestBody,
  getRequestUrl,
  getLayout,
  getExamples,
  getAllBodies,
  buildWsdl,
  getBodyContent,
  isWellFormed,
  isNamespaceWellFormed,
  validateConversion,
  getAllCases
};
