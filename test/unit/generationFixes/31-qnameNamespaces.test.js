const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  {
    getComponentPositions,
    assignComponentNamespaces,
    combineComponentPositions,
    getComponentNamespace,
    findComponentByQName
  } = require('../../../lib/utils/componentNamespaces'),
  {
    REPROS_DIR,
    convertFolder,
    convertWsdl,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllCases
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  USER_SPEC_DIR = path.join(__dirname, '../../data/generationFixes/userSpec'),
  VALID_WSDLS11_DIR = path.join(__dirname, '../../data/validWSDLs11'),
  // r11: the binding's prefix is bound to urn:other, which defines no EchoPortType; the one of urn:echo is used.
  FOREIGN_PREFIX = readRepro('i31-foreignPrefix.wsdl'),
  FOREIGN_MESSAGE = FOREIGN_PREFIX.replace('type="other:EchoPortType"', 'type="tns:EchoPortType"')
    .replace('<input message="tns:EchoIn"/>', '<input message="other:EchoIn"/>'),
  FOREIGN_FAULT = FOREIGN_MESSAGE
    .replace('<message name="EchoOut">',
      '<message name="EchoFault"><part name="f" element="tns:EchoResponse"/></message>\n  <message name="EchoOut">')
    .replace('<output message="tns:EchoOut"/></operation>',
      '<output message="tns:EchoOut"/><fault name="EchoFault" message="other:EchoFault"/></operation>')
    .replace('<output><soap:body use="literal"/></output></operation>', '<output><soap:body use="literal"/></output>' +
      '<fault name="EchoFault"><soap:fault name="EchoFault" use="literal"/></fault></operation>'),
  FOREIGN_HEADER = FOREIGN_PREFIX.replace('type="other:EchoPortType"', 'type="tns:EchoPortType"')
    .replace('<input><soap:body use="literal"/></input>', '<input><soap:header message="other:EchoOut" ' +
      'part="parameters" use="literal"><soap:headerfault message="other:EchoIn" part="parameters" use="literal"/>' +
      '</soap:header><soap:body use="literal"/></input>'),
  PORTTYPE_MISMATCH_R11 = {
    code: 'QNAME_NAMESPACE_MISMATCH',
    message: 'Binding "EchoBinding" references portType "other:EchoPortType" in namespace "urn:other", but ' +
      'EchoPortType is only defined in "urn:echo". It was used anyway.',
    binding: 'EchoBinding',
    portType: 'other:EchoPortType'
  },
  INPUT_MISMATCH = {
    code: 'QNAME_NAMESPACE_MISMATCH',
    message: 'The input of operation "Echo" in portType "EchoPortType" references message "other:EchoIn" in ' +
      'namespace "urn:other", but EchoIn is only defined in "urn:echo". It was used anyway.',
    portType: 'EchoPortType',
    operation: 'Echo',
    wsdlMessage: 'other:EchoIn'
  },
  // The definitions whose references name a namespace that does not define them, on purpose or by mistake.
  KNOWN_MISMATCHED = [
    'repros/i31-foreignPrefix.wsdl',
    // Its x:f outfault ref names a namespace without that fault, on purpose (issue 39).
    'repros/i39-namespaces',
    'validWSDLs11/mergedW3.wsdl'
  ];

/**
 * Returns a copy of a collection without its generated ids, so two conversions can be compared
 * @param {object} value the collection or one of its values
 * @returns {object} the copy
 */
function withoutIds(value) {
  if (Array.isArray(value)) {
    return value.map(withoutIds);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value).filter((key) => { return key !== 'id' && key !== '_postman_id'; })
      .reduce((copy, key) => {
        copy[key] = withoutIds(value[key]);
        return copy;
      }, {});
  }
  return value;
}

/**
 * Converts a folder repro of test/data/generationFixes/repros, root root.wsdl
 * @param {string} folder the repro folder name
 * @param {string} requestType SOAP or HTTP
 * @param {Function} filter keeps the files of the folder it returns true for
 * @returns {Promise<object>} { result, collection, requests }
 */
async function convertRepro(folder, requestType, filter = () => { return true; }) {
  const { result } = await convertFolder(readFolder(path.join(REPROS_DIR, folder), 'root.wsdl').filter(filter),
      { requestType }),
    collection = getCollection(result);
  return { result, collection, requests: getRequests(collection) };
}

/**
 * Converts a WSDL and returns its result, collection and requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, collection, requests }
 */
async function convert(content, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    collection = getCollection(result);
  return { result, collection, requests: getRequests(collection) };
}

/**
 * Returns the request of a collection with a name
 * @param {Array} requests the requests
 * @param {string} name the request name
 * @returns {object} the request
 */
function getRequest(requests, name) {
  const found = requests.filter((request) => { return request.name === name; });
  expect(found, name).to.have.length(1);
  return found[0];
}

/**
 * Returns the URL of a v3 or v2.1 request as written
 * @param {object} request the request item
 * @returns {string} the URL
 */
function getUrl(request) {
  if (request.$kind) {
    return request.url;
  }
  const url = request.request.url;
  return typeof url === 'string' ? url : url.host.join('.') + '/' + url.path.join('/');
}

/**
 * Validates the requests generated in HTTP mode for a folder repro, the request bodies edited first
 * @param {string} folder the repro folder name
 * @param {Function} edit changes a request body, none to validate the bodies as generated
 * @returns {Promise<Array>} [{ name, reasons, responses }]: the mismatch reasons of each request and its responses
 */
function validateRepro(folder, edit) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder',
      data: readFolder(path.join(REPROS_DIR, folder), 'root.wsdl') },
    { requestType: 'HTTP', detailedBlobValidation: true });
    schemaPack.mergeAndValidate((mergeError) => {
      if (mergeError) {
        return reject(mergeError);
      }
      schemaPack.convert((convertError, conversion) => {
        if (convertError) {
          return reject(convertError);
        }
        const items = getRequests(getCollection(conversion)).map((item) => {
          if (edit) {
            item.request.body.raw = edit(item.request.body.raw);
          }
          return item;
        });
        schemaPack.validateTransaction(items, (error, result) => {
          if (error) {
            return reject(error);
          }
          resolve(items.map((item) => {
            const endpoint = result.requests[item.id].endpoints[0];
            return {
              name: item.name,
              reasons: endpoint.mismatches.map((mismatch) => { return mismatch.reason; }),
              responses: Object.values(endpoint.responses).map((response) => {
                return response.mismatches.map((mismatch) => { return mismatch.reason; });
              })
            };
          }));
        });
      });
    });
  });
}

describe('Issue 31: binding@type resolves to the portType of its namespace', function() {
  MODES.forEach((requestType) => {
    it(`a binding of b:PT uses b's portType and message, not a's (${requestType})`, async function() {
      const { requests, collection } = await convertRepro('i31', requestType),
        body = getRequestBody(requests[0]);
      expect(requests.map((request) => { return [request.name, getUrl(request)]; }))
        .to.deep.equal([['Op', '{{BPortBaseUrl}}/b']]);
      expect(body).to.equal('<?xml version="1.0" encoding="utf-8"?>\n' +
        '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
        '  <soap:Body>\n' +
        '    <tns2:Reqb xmlns:tns2="urn:b">\n' +
        '      <tns2:from_b>string</tns2:from_b>\n' +
        '    </tns2:Reqb>\n' +
        '  </soap:Body>\n' +
        '</soap:Envelope>\n');
      expect(JSON.stringify(collection)).to.not.include('Reqa');
    });

    it(`a binding of a:PT uses a's portType (${requestType})`, async function() {
      const { requests } = await convertRepro('i31-folderA', requestType),
        body = getRequestBody(requests[0]);
      expect(body).to.include('<tns1:Reqa xmlns:tns1="urn:a">').and.to.include('<tns1:from_a>string</tns1:from_a>');
      expect(body).to.not.include('Reqb');
    });

    it(`resolves a portType of a file imported by an imported file: a imports c (${requestType})`, async function() {
      const { requests } = await convertRepro('i31-importChain', requestType),
        body = getRequestBody(requests[0]);
      expect(body).to.include('<tns2:Reqc xmlns:tns2="urn:c">').and.to.include('<tns2:from_c>string</tns2:from_c>');
      expect(body).to.not.include('Reqb');
    });
  });

  it('reports no warning when every reference resolves in its namespace (SOAP)', async function() {
    for (const folder of ['i31', 'i31-folderA', 'i31-importChain', 'i31-message', 'i31-portBinding']) {
      const { result } = await convertRepro(folder, 'SOAP');
      expect(result.warnings, folder).to.deep.equal([]);
    }
  });

  it('does not write the namespaces of merged components into the merged WSDL', function(done) {
    const schemaPack = new SchemaPack({ type: 'folder', data: readFolder(path.join(REPROS_DIR, 'i31'), 'root.wsdl') },
      { requestType: 'SOAP' });
    schemaPack.mergeAndValidate((error, status) => {
      expect(error).to.equal(null);
      expect(status.result).to.equal(true);
      // Only the three definitions elements carry a targetNamespace (two of them inside the root's types schemas).
      expect(schemaPack.input.data).to.not.match(/<(?:\w+:)?(?:portType|message|binding)\b[^>]*targetNamespace/);
      expect(schemaPack.input.data.match(/targetNamespace=/g)).to.have.length(3);
      done();
    });
  });
});

describe('Issue 31: portType operation and soap:header messages resolve in their namespace', function() {
  MODES.forEach((requestType) => {
    it(`the input, output, fault, soap:header and soap:headerfault use b's messages (${requestType})`,
      async function() {
        const { requests, collection } = await convertRepro('i31-message', requestType),
          op = getRequest(requests, 'Op'),
          examples = getExamples(op);
        expect(getRequestBody(op)).to.include('<tns2:Headb xmlns:tns2="urn:b">string</tns2:Headb>')
          .and.to.include('<tns2:Reqb xmlns:tns2="urn:b">');
        expect(examples.map((example) => { return example.name; }))
          .to.deep.equal(['Op response', 'Op fault - Faultb', 'Op header fault - Faultb']);
        expect(examples[0].body).to.include('<tns2:Headb xmlns:tns2="urn:b">string</tns2:Headb>')
          .and.to.include('<tns2:Reqb xmlns:tns2="urn:b">');
        examples.slice(1).forEach((example) => {
          expect(example.body, example.name).to.include('<tns2:Faultb xmlns:tns2="urn:b">string</tns2:Faultb>');
        });
        expect(JSON.stringify(collection)).to.not.match(/Reqa|Heada|Faulta|urn:a/);
      });

    it(`a multi-part message uses the parts of b's message (${requestType})`, async function() {
      const { requests } = await convertRepro('i31-message', requestType),
        multi = getRequest(requests, 'Multi');
      expect(getRequestBody(multi)).to.include('  <soap:Body>\n' +
        '    <tns2:Reqb xmlns:tns2="urn:b">\n' +
        '      <tns2:from_b>string</tns2:from_b>\n' +
        '    </tns2:Reqb>\n' +
        '    <tns2:Headb xmlns:tns2="urn:b">string</tns2:Headb>\n' +
        '  </soap:Body>');
      expect(getExamples(multi)[0].body).to.include('<tns2:Headb xmlns:tns2="urn:b">string</tns2:Headb>');
    });
  });
});

describe('Issue 31: port@binding resolves to the binding of its namespace', function() {
  MODES.forEach((requestType) => {
    it(`each of two same-named bindings gets the port that references it (${requestType})`, async function() {
      const { requests, collection } = await convertRepro('i31-portBinding', requestType),
        folders = (collection.items || collection.item).map((folder) => {
          return [folder.name, getRequests(folder).map((request) => { return request.name; })];
        });
      expect(folders).to.deep.equal([['APort', ['Opa']], ['BPort', ['Opb']]]);
      expect(getUrl(getRequest(requests, 'Opa'))).to.equal('{{APortBaseUrl}}/a');
      expect(getUrl(getRequest(requests, 'Opb'))).to.equal('{{BPortBaseUrl}}/b');
      expect(getRequestBody(getRequest(requests, 'Opb'))).to.include('<tns2:Reqb xmlns:tns2="urn:b">');
    });
  });
});

describe('Issue 31: QNAME_NAMESPACE_MISMATCH', function() {
  it('reports a binding@type whose namespace defines no such portType: r11 (SOAP)', async function() {
    const { result } = await convert(FOREIGN_PREFIX, 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_MISMATCH_R11]);
  });

  MODES.forEach((requestType) => {
    it(`r11 keeps the collection of the valid definition (${requestType})`, async function() {
      const foreign = await convert(FOREIGN_PREFIX, requestType),
        valid = await convert(readRepro('i30-base.wsdl'), requestType);
      expect(withoutIds(foreign.collection)).to.deep.equal(withoutIds(valid.collection));
      expect(getRequestBody(foreign.requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
      // Diagnostics never go into a description.
      expect(JSON.stringify(foreign.collection)).to.not.include('urn:other');
    });
  });

  it('has no warnings in HTTP mode', async function() {
    const { result } = await convert(FOREIGN_PREFIX, 'HTTP');
    expect(result).to.not.have.property('warnings');
  });

  it('is reported once for a binding with several operations (SOAP)', async function() {
    const content = FOREIGN_PREFIX
        .replace('</portType>', '<operation name="Echo2"><input message="tns:EchoIn"/></operation></portType>')
        .replace('</binding>', '<operation name="Echo2"><soap:operation soapAction="urn:echo#Echo2"/>' +
          '<input><soap:body use="literal"/></input></operation></binding>'),
      { result, requests } = await convert(content, 'SOAP');
    expect(requests).to.have.length(2);
    expect(result.warnings).to.deep.equal([PORTTYPE_MISMATCH_R11]);
  });

  it('reads the prefix of binding@type on the binding element (SOAP)', async function() {
    const declared = await convert(FOREIGN_PREFIX.replace('<binding name="EchoBinding"',
        '<binding name="EchoBinding" xmlns:other="urn:echo"'), 'SOAP'),
      rebound = await convert(readRepro('i30-base.wsdl').replace('<binding name="EchoBinding"',
        '<binding name="EchoBinding" xmlns:tns="urn:other"'), 'SOAP');
    expect(declared.result.warnings).to.deep.equal([]);
    expect(rebound.result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'Binding "EchoBinding" references portType "tns:EchoPortType" in namespace "urn:other", but ' +
        'EchoPortType is only defined in "urn:echo". It was used anyway.',
      binding: 'EchoBinding',
      portType: 'tns:EchoPortType'
    }]);
    expect(getRequestBody(rebound.requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
  });

  it('does not report an undeclared prefix, which resolves by local name as before (SOAP)', async function() {
    const { result, requests } = await convert(readRepro('i30-base.wsdl')
      .replace('type="tns:EchoPortType"', 'type="foo:EchoPortType"'), 'SOAP');
    expect(result.warnings).to.deep.equal([]);
    expect(getRequestBody(requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
  });

  it('reports a portType operation input message of another namespace (SOAP)', async function() {
    const { result, requests } = await convert(FOREIGN_MESSAGE, 'SOAP');
    expect(result.warnings).to.deep.equal([INPUT_MISMATCH]);
    expect(getRequestBody(requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
  });

  it('reports a portType operation fault message of another namespace, naming the fault (SOAP)', async function() {
    const { result, requests } = await convert(FOREIGN_FAULT, 'SOAP');
    expect(result.warnings).to.deep.equal([INPUT_MISMATCH, {
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'The fault "EchoFault" of operation "Echo" in portType "EchoPortType" references message ' +
        '"other:EchoFault" in namespace "urn:other", but EchoFault is only defined in "urn:echo". It was used anyway.',
      portType: 'EchoPortType',
      operation: 'Echo',
      wsdlMessage: 'other:EchoFault'
    }]);
    expect(getExamples(requests[0]).map((example) => { return example.name; }))
      .to.deep.equal(['Echo response', 'Echo fault - EchoResponse']);
  });

  it('reports soap:header and soap:headerfault messages of another namespace (SOAP)', async function() {
    const { result, requests } = await convert(FOREIGN_HEADER, 'SOAP');
    expect(result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'The soap:headerfault of the input of operation "Echo" in binding "EchoBinding" references message ' +
        '"other:EchoIn" in namespace "urn:other", but EchoIn is only defined in "urn:echo". It was used anyway.',
      binding: 'EchoBinding',
      operation: 'Echo',
      wsdlMessage: 'other:EchoIn'
    }, {
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'The soap:header of the input of operation "Echo" in binding "EchoBinding" references message ' +
        '"other:EchoOut" in namespace "urn:other", but EchoOut is only defined in "urn:echo". It was used anyway.',
      binding: 'EchoBinding',
      operation: 'Echo',
      wsdlMessage: 'other:EchoOut'
    }]);
    expect(getRequestBody(requests[0])).to.include('<soap:Header>\n    <tns:EchoResponse xmlns:tns="urn:echo">');
  });

  it('names a SOAP 1.2 soap12:header and soap12:headerfault by their tag as written (SOAP)', async function() {
    const content = FOREIGN_HEADER.replace('xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"',
        'xmlns:soap12="http://schemas.xmlsoap.org/wsdl/soap12/"').replace(/<soap:/g, '<soap12:')
        .replace(/<\/soap:/g, '</soap12:'),
      { result, requests } = await convert(content, 'SOAP');
    expect(result.warnings.map((warning) => { return warning.message; })).to.deep.equal([
      'The soap12:headerfault of the input of operation "Echo" in binding "EchoBinding" references message ' +
        '"other:EchoIn" in namespace "urn:other", but EchoIn is only defined in "urn:echo". It was used anyway.',
      'The soap12:header of the input of operation "Echo" in binding "EchoBinding" references message ' +
        '"other:EchoOut" in namespace "urn:other", but EchoOut is only defined in "urn:echo". It was used anyway.'
    ]);
    expect(getRequestBody(requests[0])).to.include('<soap12:Header>\n    <tns:EchoResponse xmlns:tns="urn:echo">');
  });

  it('reads an unprefixed reference in the default namespace, here the WSDL namespace (SOAP)', async function() {
    const content = readRepro('i30-base.wsdl').replace('type="tns:EchoPortType"', 'type="EchoPortType"')
        .replace('message="tns:EchoIn"', 'message="EchoIn"').replace('message="tns:EchoOut"', 'message="EchoOut"'),
      { result, requests } = await convert(content, 'SOAP'),
      wsdlNamespace = 'in namespace "http://schemas.xmlsoap.org/wsdl/"';
    // Namespaces in XML 1.0 section 6.2: the default namespace applies to an unprefixed QName.
    expect(result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: `Binding "EchoBinding" references portType "EchoPortType" ${wsdlNamespace}, but EchoPortType is only ` +
        'defined in "urn:echo". It was used anyway.',
      binding: 'EchoBinding',
      portType: 'EchoPortType'
    }, {
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'The input of operation "Echo" in portType "EchoPortType" references message "EchoIn" ' +
        `${wsdlNamespace}, but EchoIn is only defined in "urn:echo". It was used anyway.`,
      portType: 'EchoPortType',
      operation: 'Echo',
      wsdlMessage: 'EchoIn'
    }, {
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'The output of operation "Echo" in portType "EchoPortType" references message "EchoOut" ' +
        `${wsdlNamespace}, but EchoOut is only defined in "urn:echo". It was used anyway.`,
      portType: 'EchoPortType',
      operation: 'Echo',
      wsdlMessage: 'EchoOut'
    }]);
    expect(getRequestBody(requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
  });

  it('reads the prefix of a message reference on the input and on its portType (SOAP)', async function() {
    const onInput = await convert(FOREIGN_MESSAGE.replace('<input message="other:EchoIn"/>',
        '<input xmlns:other="urn:echo" message="other:EchoIn"/>'), 'SOAP'),
      onPortType = await convert(FOREIGN_MESSAGE.replace('<portType name="EchoPortType">',
        '<portType name="EchoPortType" xmlns:other="urn:echo">'), 'SOAP');
    expect(onInput.result.warnings).to.deep.equal([]);
    expect(onPortType.result.warnings).to.deep.equal([]);
  });

  it('names the wsdl:import that was not loaded: b.wsdl missing from the folder (SOAP)', async function() {
    const { result, requests } = await convertRepro('i31', 'SOAP', (file) => { return file.fileName !== '/b.wsdl'; });
    expect(result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'Binding "BBinding" references portType "b:PT" in namespace "urn:b", but PT is only defined in ' +
        '"urn:a". It was used anyway. It is expected from wsdl:import location="b.wsdl", which was not loaded.',
      binding: 'BBinding',
      portType: 'b:PT'
    }]);
    expect(getRequestBody(requests[0])).to.include('<tns1:Reqa xmlns:tns1="urn:a">');
  });

  it('reports the hand-merged W3C example, whose portType is not in the namespace of defs: (SOAP)', async function() {
    const { result } = await convertWsdl(fs.readFileSync(path.join(VALID_WSDLS11_DIR, 'mergedW3.wsdl'), 'utf8'));
    expect(result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'Binding "StockQuoteBinding" references portType "defs:StockQuotePortType" in namespace ' +
        '"http://example.com/stockquote/definitions", but StockQuotePortType is only defined in ' +
        '"http://example.com/stockquote/service". It was used anyway. It is expected from wsdl:import ' +
        'location="http://example.com/stockquote/stockquote.wsdl", which was not loaded.',
      binding: 'StockQuoteBinding',
      portType: 'defs:StockQuotePortType'
    }]);
  });
});

describe('Issue 31: validateTransaction resolves messages as the converter does', function() {
  it('accepts the Body parts the converter writes for the folder repros', async function() {
    for (const folder of ['i31', 'i31-message', 'i31-portBinding', 'i31-importChain']) {
      const validations = await validateRepro(folder);
      validations.forEach(({ name, reasons, responses }) => {
        [reasons, ...responses].forEach((mismatches) => {
          expect(mismatches.filter((reason) => { return reason.startsWith('The Body must hold'); }), folder + name)
            .to.deep.equal([]);
        });
      });
    }
  });

  it('rejects the body of the same-named message of another namespace', async function() {
    const [validation] = await validateRepro('i31', (body) => {
      return body.replace(/urn:b/g, 'urn:a').replace(/Reqb/g, 'Reqa').replace(/from_b/g, 'from_a');
    });
    expect(validation.reasons).to.deep.equal(['The Body must hold Reqb ("urn:b"), in that order and nothing else, ' +
      'not Reqa ("urn:a")']);
  });

  it('validates the single-file definitions whose references fall back with no mismatch', async function() {
    for (const content of [FOREIGN_PREFIX, FOREIGN_MESSAGE, FOREIGN_HEADER]) {
      const validations = await new Promise((resolve, reject) => {
        const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
          { requestType: 'HTTP' });
        schemaPack.mergeAndValidate(() => {
          schemaPack.convert((convertError, conversion) => {
            if (convertError) {
              return reject(convertError);
            }
            const items = getRequests(getCollection(conversion));
            schemaPack.validateTransaction(items, (error, result) => {
              return error ? reject(error) : resolve(Object.values(result.requests));
            });
          });
        });
      });
      validations.forEach((request) => {
        expect(request.endpoints[0].mismatches).to.deep.equal([]);
        Object.values(request.endpoints[0].responses).forEach((response) => {
          expect(response.mismatches).to.deep.equal([]);
        });
      });
    }
  });
});

describe('Issue 31: component namespaces', function() {
  const definitions = { '@_targetNamespace': 'urn:root', '@_xmlns:tns': 'urn:root', '@_xmlns:a': 'urn:a',
      '@_xmlns:other': 'urn:other' },
    first = { '@_name': 'PT' },
    second = { '@_name': 'PT' },
    other = { '@_name': 'Other' };

  it('returns the first local-name match whenever the components share one namespace', function() {
    ['tns:PT', 'other:PT', 'foo:PT', 'PT'].forEach((qName) => {
      expect(findComponentByQName([other, first, second], qName, [definitions], definitions).component, qName)
        .to.equal(first);
    });
    expect(findComponentByQName([other], 'tns:PT', [definitions], definitions)).to.deep.equal({ component: undefined });
    expect(findComponentByQName(undefined, 'tns:PT', [definitions], definitions))
      .to.deep.equal({ component: undefined });
  });

  it('reports a mismatch only for a declared prefix of a namespace without the component', function() {
    expect(findComponentByQName([first], 'other:PT', [definitions], definitions))
      .to.deep.equal({ component: first, mismatch: { namespace: 'urn:other', definedIn: ['urn:root'] } });
    expect(findComponentByQName([first], 'foo:PT', [definitions], definitions)).to.deep.equal({ component: first });
    expect(findComponentByQName([first], 'tns:PT', [definitions], definitions)).to.deep.equal({ component: first });
  });

  it('keeps the namespace of merged components across the merged text, and combines a later merge', function() {
    const root = { 'wsdl:definitions': { '@_targetNamespace': 'urn:root',
        'wsdl:portType': [{ '@_name': 'PT' }, { '@_name': 'PT' }], 'wsdl:message': { '@_name': 'M' },
        'wsdl:types': {} } },
      merged = new Map([[root['wsdl:definitions']['wsdl:portType'][1], 'urn:a']]),
      positions = getComponentPositions(root, 'wsdl:definitions', merged),
      reparsed = JSON.parse(JSON.stringify(root)),
      reparsedTypes = reparsed['wsdl:definitions']['wsdl:portType'];
    expect(positions).to.deep.equal({ definitions: 'wsdl:definitions', components: {
      'wsdl:portType': [null, { name: 'PT', namespace: 'urn:a' }], 'wsdl:message': [null] } });
    assignComponentNamespaces(reparsed, positions);
    expect(getComponentNamespace(reparsedTypes[0], reparsed['wsdl:definitions'])).to.equal('urn:root');
    expect(getComponentNamespace(reparsedTypes[1], reparsed['wsdl:definitions'])).to.equal('urn:a');
    expect(combineComponentPositions(positions, { definitions: 'wsdl:definitions', components: {
      'wsdl:portType': [null, null, { name: 'PT', namespace: 'urn:b' }] } })).to.deep.equal({
      definitions: 'wsdl:definitions', components: {
        'wsdl:portType': [null, { name: 'PT', namespace: 'urn:a' }, { name: 'PT', namespace: 'urn:b' }] } });
    expect(combineComponentPositions(undefined, positions)).to.equal(positions);
  });

  it('ignores positions that no longer match the parsed nodes', function() {
    const reparsed = { 'wsdl:definitions': { 'wsdl:portType': [{ '@_name': 'Renamed' }] } };
    assignComponentNamespaces(reparsed, { definitions: 'wsdl:definitions',
      components: { 'wsdl:portType': [{ name: 'PT', namespace: 'urn:a' }], 'wsdl:message': [null] } });
    expect(getComponentNamespace(reparsed['wsdl:definitions']['wsdl:portType'][0], { '@_targetNamespace': 'urn:x' }))
      .to.equal('urn:x');
  });
});

describe('Issue 31: definitions with one namespace per name have no QNAME_NAMESPACE_MISMATCH warning', function() {
  // Every corpus fixture, repro and validWSDLs11 file is converted, which takes longer than the default 2 seconds.
  // eslint-disable-next-line no-invalid-this
  this.timeout(180000);

  it('only the known mismatched definitions of the corpus, repros, user specs and validWSDLs11 (SOAP)',
    async function() {
      const cases = getAllCases(),
        reported = [];
      ['user.wsdl', 'edited.wsdl'].forEach((file) => {
        cases.push({ name: 'userSpec/' + file, convert: (options) => {
          return convertWsdl(fs.readFileSync(path.join(USER_SPEC_DIR, file), 'utf8'), options);
        } });
      });
      fs.readdirSync(VALID_WSDLS11_DIR).filter((file) => { return file.endsWith('.wsdl'); }).forEach((file) => {
        cases.push({ name: 'validWSDLs11/' + file, convert: (options) => {
          return convertWsdl(fs.readFileSync(path.join(VALID_WSDLS11_DIR, file), 'utf8'), options);
        } });
      });
      for (const testCase of cases) {
        let conversion;
        try {
          conversion = await testCase.convert({ requestType: 'SOAP' });
        }
        catch (error) {
          // A definition the converter rejects has no warnings to check.
          continue;
        }
        if (conversion.result && (conversion.result.warnings || []).some((warning) => {
          return warning.code === 'QNAME_NAMESPACE_MISMATCH';
        })) {
          reported.push(testCase.name);
        }
      }
      expect(cases.length).to.be.above(200);
      expect(reported.sort()).to.deep.equal(KNOWN_MISMATCHED);
    });
});
