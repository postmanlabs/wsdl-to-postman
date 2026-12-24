const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { XMLParser } = require('../../../lib/XMLParser'),
  { SOAPBody } = require('../../../lib/utils/SOAPBody'),
  { createMissingRootElement } = require('../../../lib/utils/WSDLElementUtils'),
  {
    CORPUS_DIR,
    REPROS_DIR,
    convertWsdl,
    convertCorpus,
    convertFolder,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllBodies,
    isWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  COLOUR_PLACEHOLDER = '<tns:colour>The element or type could not be found tns:Colour</tns:colour>',
  NOT_DECLARED_PLACEHOLDER = '<tns:NotDeclared xmlns:tns="urn:ex">The element or type could not be found ' +
    'tns:NotDeclared</tns:NotDeclared>',
  // Bodies that are not well-formed for reasons owned by later issues, keyed by case name.
  KNOWN_MALFORMED = {
    // Issue 13: SOAP-encoded arrays render as an invalid <@_...:arrayType/> element.
    'corpus/axis1-interop-rpc-encoded.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    'repros/i13.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    'repros/i13b.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    // Issue 28: enumeration values such as 'R&D' and '<none>' are not escaped.
    'repros/i28.wsdl': (body) => { return body.includes('R&D'); }
  };

/**
 * Returns the request of a collection with the given name and, optionally, SOAP version
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @param {string} envelopePrefix the SOAP envelope prefix the body must use, e.g. 'soap12'
 * @returns {object} the request
 */
function getRequest(result, name, envelopePrefix = 'soap') {
  return getRequests(getCollection(result)).find((request) => {
    const body = getRequestBody(request);
    return request.name === name && typeof body === 'string' && body.includes(`<${envelopePrefix}:Envelope`);
  });
}

/**
 * Returns the ELEMENT_NOT_FOUND warnings of a conversion result
 * @param {object} result the conversion result
 * @returns {Array} the warnings
 */
function getElementNotFound(result) {
  return result.warnings.filter((warning) => { return warning.code === 'ELEMENT_NOT_FOUND'; });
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

describe('Issue 2: an unresolved child keeps its name and namespace', function() {
  MODES.forEach((requestType) => {
    it(`names the missing type in a qualified child placeholder (i2, ${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2.wsdl'), { requestType }),
        body = getRequestBody(getRequest(result, 'PlaceOrder'));
      expect(body).to.match(new RegExp('<tns:Order xmlns:tns="urn:ex">\\s*<tns:id>100</tns:id>\\s*' +
        COLOUR_PLACEHOLDER + '\\s*</tns:Order>'));
    });

    it(`names the missing type in the xsd-features typo placeholder (${requestType})`, async function() {
      const { result } = await convertCorpus('xsd-features.wsdl', { requestType }),
        body = getRequestBody(getRequest(result, 'Hold'));
      expect(body).to.include('<f:typo>The element or type could not be found f:Colour</f:typo>');
    });

    it(`resolves a global attribute declared in another schema (xsd-features, ${requestType})`, async function() {
      const { result } = await convertCorpus('xsd-features.wsdl', { requestType }),
        examples = getExamples(getRequest(result, 'Hold'));
      expect(examples[0].body).to.include('<f:models xmlns:f="urn:acme:features" local="100" f:globalAttr="string">');
      getAllBodies(getCollection(result)).forEach((body) => {
        expect(body).to.not.include('could not be found f:globalAttr');
      });
    });

    it(`renders an undeclared attribute ref as a named attribute placeholder (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2-attribute-ref.wsdl'), { requestType }),
        body = getRequestBody(getRequest(result, 'PlaceOrder'));
      expect(body).to.include('<tns:Order xmlns:tns="urn:ex" tns:nope="The element or type could not be found ' +
        'tns:nope">');
      expect(body).to.not.match(/<tns:nope[\s>/]/);
      expect(body).to.include(COLOUR_PLACEHOLDER);
    });

    it(`keeps the placeholder in a SOAP 1.2 envelope too (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2-two-bindings.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'PlaceOrder', 'soap12'))).to.include(COLOUR_PLACEHOLDER);
      expect(getRequestBody(getRequest(result, 'PlaceOrder', 'soap'))).to.include(COLOUR_PLACEHOLDER);
    });
  });
});

describe('Issue 2: an unresolved part root is that element in its namespace', function() {
  MODES.forEach((requestType) => {
    it(`renders the missing part element instead of <error> (i2, ${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2.wsdl'), { requestType }),
        examples = getExamples(getRequest(result, 'PlaceOrder'));
      expect(examples).to.have.length(1);
      expect(examples[0].body).to.match(new RegExp('<soap:Body>\\s*' + NOT_DECLARED_PLACEHOLDER +
        '\\s*</soap:Body>'));
      getAllBodies(getCollection(result)).forEach((body) => {
        expect(body).to.not.include('<error>');
      });
    });

    it(`names the missing type of a declared part element (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2-root-type.wsdl'), { requestType });
      expect(getExamples(getRequest(result, 'PlaceOrder'))[0].body).to.include('<tns:Receipt xmlns:tns="urn:ex">' +
        'The element or type could not be found tns:ReceiptType</tns:Receipt>');
    });

    it(`renders missing header, input and fault messages the same way (i32, ${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i32.wsdl'), { requestType }),
        request = getRequest(result, 'Echo'),
        fault = getExamples(request).find((example) => { return example.name === 'Echo fault - FaultX'; });
      expect(getRequestBody(request)).to.match(new RegExp('<soap:Header>\\s*<tns:HdrX xmlns:tns="urn:echo">' +
        'The element or type could not be found tns:HdrX</tns:HdrX>\\s*</soap:Header>\\s*<soap:Body>\\s*' +
        '<tns:EchoInX xmlns:tns="urn:echo">The element or type could not be found tns:EchoInX</tns:EchoInX>'));
      if (requestType === 'SOAP') {
        expect(fault.body).to.match(new RegExp('<detail>\\s*<tns:FaultX xmlns:tns="urn:echo">' +
          'The element or type could not be found tns:FaultX</tns:FaultX>\\s*</detail>'));
      }
      else {
        // The v2.1 fault example carries no fault envelope, only its name.
        expect(fault).to.be.an('object');
      }
    });

    it(`renders a missing WSDL 2.0 input element in its namespace (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i2-wsdl20.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'Submit'))).to.include('<tns:NotDeclared xmlns:tns="urn:ex20">' +
        'The element or type could not be found tns:NotDeclared</tns:NotDeclared>');
    });
  });
});

describe('Issue 2: createMissingRootElement', function() {
  const render = (element) => {
    const xmlParser = new XMLParser();
    return xmlParser.parseObjectToXML(new SOAPBody(xmlParser).create(element)).trim();
  };

  it('takes the namespace the innermost scope binds to the prefix', function() {
    const element = createMissingRootElement('tns:Gone',
      [{}, { '@_xmlns:tns': 'urn:inner' }, { '@_xmlns:tns': 'urn:outer' }]);
    expect(render(element)).to.equal('<tns:Gone xmlns:tns="urn:inner">The element or type could not be found ' +
      'tns:Gone</tns:Gone>');
  });

  it('puts an unprefixed reference in the default namespace', function() {
    expect(render(createMissingRootElement('Gone', [{ '@_xmlns': 'urn:default' }]))).to.equal(
      '<Gone xmlns="urn:default">The element or type could not be found Gone</Gone>');
  });

  it('leaves the placeholder of an undeclared prefix in no namespace', function() {
    expect(render(createMissingRootElement('zz:Gone', [{ '@_xmlns:tns': 'urn:ex' }]))).to.equal(
      '<Gone>The element or type could not be found zz:Gone</Gone>');
  });
});

describe('Issue 2: ELEMENT_NOT_FOUND warnings', function() {
  it('reports the unresolved child, and not the missing part root (i2)', async function() {
    const { result } = await convertWsdl(readRepro('i2.wsdl')),
      warnings = getElementNotFound(result);
    expect(warnings).to.deep.equal([{
      code: 'ELEMENT_NOT_FOUND',
      message: 'The element colour in the input of operation PlaceOrder could not be resolved from the schema ' +
        '(tns:Colour), so the generated XML contains a placeholder.',
      operation: 'PlaceOrder',
      binding: 'B',
      part: 'input',
      element: 'colour'
    }]);
    expect(warnings.filter((warning) => { return JSON.stringify(warning).includes('NotDeclared'); }))
      .to.have.length(0);
  });

  it('reports the xsd-features typo and nothing about globalAttr', async function() {
    const { result } = await convertCorpus('xsd-features.wsdl');
    expect(getElementNotFound(result).filter((warning) => {
      return warning.element === 'typo' && warning.part === 'input' && warning.operation === 'Hold';
    })).to.have.length(1);
    expect(result.warnings.filter((warning) => { return JSON.stringify(warning).includes('globalAttr'); }))
      .to.have.length(0);
  });

  it('reports an undeclared attribute ref by its local name', async function() {
    const { result } = await convertWsdl(readRepro('i2-attribute-ref.wsdl')),
      warnings = getElementNotFound(result);
    expect(warnings.filter((warning) => {
      return warning.attribute === 'nope' && warning.part === 'input' && warning.operation === 'PlaceOrder' &&
        !('element' in warning);
    })).to.have.length(1);
    expect(warnings.find((warning) => { return warning.attribute === 'nope'; }).message).to.equal('The attribute ' +
      'nope in the input of operation PlaceOrder could not be resolved from the schema (tns:nope), so the ' +
      'generated XML contains a placeholder.');
  });

  it('reports a declared part element whose type is missing', async function() {
    const { result } = await convertWsdl(readRepro('i2-root-type.wsdl'));
    expect(getElementNotFound(result).filter((warning) => {
      return warning.element === 'Receipt' && warning.part === 'output';
    })).to.have.length(1);
  });

  it('reports once per binding, whatever the number of ports', async function() {
    const { result } = await convertWsdl(readRepro('i2-two-bindings.wsdl')),
      warnings = getElementNotFound(result);
    expect(warnings.map((warning) => { return warning.binding; }).sort()).to.deep.equal(['B11', 'B12']);
    warnings.forEach((warning) => {
      expect(warning).to.include({ operation: 'PlaceOrder', part: 'input', element: 'colour' });
    });
  });

  it('gives no warnings for hello_world.wsdl', async function() {
    const { result } = await convertCorpus('hello_world.wsdl');
    expect(result.warnings).to.deep.equal([]);
  });
});

describe('Issue 2: generated bodies across the corpus and repros', function() {
  // Every corpus fixture and repro is converted, which takes longer than the default 2 seconds.
  // eslint-disable-next-line no-invalid-this
  this.timeout(120000);

  MODES.forEach((requestType) => {
    it(`have no <error> element, name every placeholder and are well-formed (${requestType})`, async function() {
      const problems = [];
      let checkedBodies = 0;
      for (const testCase of getAllCases()) {
        let conversion;
        try {
          conversion = await testCase.convert({ requestType });
        }
        catch (error) {
          // A definition the converter rejects has no bodies to check.
          continue;
        }
        if (!conversion.result || !conversion.result.result) {
          continue;
        }
        for (const body of getAllBodies(getCollection(conversion.result))) {
          // Issue 23: a message without parts gets no envelope, so its body is empty.
          if (body === '') {
            continue;
          }
          checkedBodies++;
          if (body.includes('<error>')) {
            problems.push(`${testCase.name}: <error> element`);
          }
          if ((/could not be found(?! [^\s<"]+)/).test(body) || body.includes('could not be found undefined')) {
            problems.push(`${testCase.name}: placeholder without a name`);
          }
          if (!isWellFormed(body) && !(KNOWN_MALFORMED[testCase.name] && KNOWN_MALFORMED[testCase.name](body))) {
            problems.push(`${testCase.name}: not well-formed`);
          }
        }
      }
      expect(checkedBodies).to.be.above(100);
      expect(problems).to.deep.equal([]);
    });
  });
});
