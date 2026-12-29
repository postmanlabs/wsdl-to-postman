const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  {
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  DEFINED_MESSAGES = 'Defined messages: EchoIn, EchoOut, EchoFault, Hdr.',
  INPUT_NOT_FOUND = {
    code: 'MESSAGE_NOT_FOUND',
    message: 'The input of operation "Echo" in portType "EchoPortType" references message "tns:EchoInX", which is ' +
      'not defined. Defined messages: EchoIn, EchoOut. The generated XML contains a placeholder.',
    portType: 'EchoPortType',
    operation: 'Echo',
    wsdlMessage: 'tns:EchoInX'
  },
  HEADER_NOT_FOUND = {
    code: 'MESSAGE_NOT_FOUND',
    message: 'The soap:header of the input of operation "Echo" in binding "EchoBinding" references message ' +
      '"tns:HdrX", which is not defined. Defined messages: EchoIn, EchoOut. The generated XML contains a placeholder.',
    binding: 'EchoBinding',
    operation: 'Echo',
    wsdlMessage: 'tns:HdrX'
  },
  FAULT_NOT_FOUND = {
    code: 'MESSAGE_NOT_FOUND',
    message: 'The fault "Oops" of operation "Echo" in portType "EchoPortType" references message "tns:FaultX", ' +
      'which is not defined. Defined messages: EchoIn, EchoOut. The generated XML contains a placeholder.',
    portType: 'EchoPortType',
    operation: 'Echo',
    wsdlMessage: 'tns:FaultX'
  },
  // The input message lives in urn:defs, whose wsdl:import is not loaded from a single file.
  IMPORTED_INPUT = readRepro('i32-valid.wsdl')
    .replace('xmlns:tns="urn:echo"', 'xmlns:tns="urn:echo" xmlns:defs="urn:defs"')
    .replace('<types>', '<import namespace="urn:defs" location="defs.wsdl"/>\n  <types>')
    .replace('<input message="tns:EchoIn"/>', '<input message="defs:EchoRequestMsg"/>'),
  // The same broken portType, bound with SOAP 1.1 and SOAP 1.2.
  TWO_BINDINGS = readRepro('i32-input.wsdl')
    .replace('xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"',
      'xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:soap12="http://schemas.xmlsoap.org/wsdl/soap12/"')
    .replace('  <service name="EchoService">', `  <binding name="EchoBinding12" type="tns:EchoPortType">
    <soap12:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <operation name="Echo"><soap12:operation soapAction="urn:echo#Echo"/>
      <input><soap12:header message="tns:Hdr" part="h" use="literal"/><soap12:body use="literal"/></input>
      <output><soap12:body use="literal"/></output></operation>
  </binding>
  <service name="EchoService">`)
    .replace('</port>', '</port>\n    <port name="EchoPort12" binding="tns:EchoBinding12">' +
      '<soap12:address location="http://localhost:8080/echo12"/></port>');

/**
 * Converts a WSDL and returns its requests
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
 * Converts a WSDL in HTTP mode and validates the generated requests and examples against it
 * @param {string} content the WSDL text
 * @returns {Promise<Array>} the mismatch reasons of each request and response, [name, reasons]
 */
function validateGenerated(content) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
      { requestType: 'HTTP' });
    schemaPack.mergeAndValidate((mergeError) => {
      if (mergeError) {
        return reject(mergeError);
      }
      schemaPack.convert((convertError, conversion) => {
        if (convertError) {
          return reject(convertError);
        }
        schemaPack.validateTransaction(getRequests(getCollection(conversion)), (error, result) => {
          if (error) {
            return reject(error);
          }
          resolve([].concat(...Object.values(result.requests).map((request) => {
            return [].concat(...request.endpoints.map((endpoint) => {
              return [[endpoint.endpoint, endpoint.mismatches.map((mismatch) => { return mismatch.reason; })]]
                .concat(Object.values(endpoint.responses).map((response) => {
                  return ['response', response.mismatches.map((mismatch) => { return mismatch.reason; })];
                }));
            }));
          })));
        });
      });
    });
  });
}

describe('Issue 32: a reference to a missing wsdl:message names the message and is reported', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a missing input message gets a placeholder naming it, and one MESSAGE_NOT_FOUND', async function () {
        const { result, requests } = await convert(readRepro('i32-input.wsdl'), requestType),
          body = getRequestBody(requests[0]);
        expect(body).to.include('<tns:EchoInX xmlns:tns="urn:echo">The element or type could not be found ' +
          'tns:EchoInX</tns:EchoInX>');
        expect(body).to.not.include('undefined');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ ...INPUT_NOT_FOUND,
            message: INPUT_NOT_FOUND.message.replace('Defined messages: EchoIn, EchoOut.', DEFINED_MESSAGES) }]);
          expect(result.warnings.every((warning) => { return warning.code !== 'PART_ELEMENT_NOT_FOUND'; }))
            .to.equal(true);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('a missing output message gives the response example a placeholder naming it', async function () {
        const { result, requests } = await convert(readRepro('i32-output.wsdl'), requestType),
          [response] = getExamples(requests[0]);
        expect(response.name).to.equal('Echo response');
        expect(response.body).to.include('<tns:EchoOutX xmlns:tns="urn:echo">The element or type could not be ' +
          'found tns:EchoOutX</tns:EchoOutX>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'MESSAGE_NOT_FOUND', message: 'The output of operation ' +
            '"Echo" in portType "EchoPortType" references message "tns:EchoOutX", which is not defined. ' +
            `${DEFINED_MESSAGES} The generated XML contains a placeholder.`, portType: 'EchoPortType',
          operation: 'Echo', wsdlMessage: 'tns:EchoOutX' }]);
        }
      });

      it('a missing fault message names the fault example after the message', async function () {
        const { result, requests } = await convert(readRepro('i32-fault.wsdl'), requestType),
          examples = getExamples(requests[0]);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['Echo response',
          'Echo fault - FaultX']);
        expect(examples[1].body).to.include('<tns:FaultX xmlns:tns="urn:echo">The element or type could not be ' +
          'found tns:FaultX</tns:FaultX>');
        if (requestType === 'SOAP') {
          expect(examples[1].body).to.include('<faultstring>FaultX fault</faultstring>');
          expect(result.warnings).to.deep.equal([{ ...FAULT_NOT_FOUND,
            message: FAULT_NOT_FOUND.message.replace('Defined messages: EchoIn, EchoOut.', DEFINED_MESSAGES) }]);
        }
      });

      it('a missing soap:header message gets a Header placeholder naming it', async function () {
        const { result, requests } = await convert(readRepro('i32-header.wsdl'), requestType),
          body = getRequestBody(requests[0]);
        expect(body).to.include('<soap:Header>\n    <tns:HdrX xmlns:tns="urn:echo">The element or type could not ' +
          'be found tns:HdrX</tns:HdrX>\n  </soap:Header>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.have.length(1);
          expect(result.warnings[0].message.startsWith('The soap:header of the input of operation "Echo" in binding ' +
            '"EchoBinding"')).to.equal(true);
          expect(result.warnings[0]).to.deep.equal({ ...HEADER_NOT_FOUND,
            message: HEADER_NOT_FOUND.message.replace('Defined messages: EchoIn, EchoOut.', DEFINED_MESSAGES) });
        }
      });

      it('the full reproduction has no "undefined" anywhere and three warnings', async function () {
        const { result, collection, requests } = await convert(readRepro('i32.wsdl'), requestType),
          body = getRequestBody(requests[0]);
        expect(JSON.stringify(collection)).to.not.include('undefined');
        expect(body).to.include('<tns:HdrX xmlns:tns="urn:echo">The element or type could not be found tns:HdrX' +
          '</tns:HdrX>');
        expect(body).to.include('<tns:EchoInX xmlns:tns="urn:echo">The element or type could not be found ' +
          'tns:EchoInX</tns:EchoInX>');
        expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['Echo response',
          'Echo fault - FaultX']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([INPUT_NOT_FOUND, HEADER_NOT_FOUND, FAULT_NOT_FOUND]);
        }
      });

      it('names the wsdl:import a missing message is expected from when it was not loaded', async function () {
        const { result, requests } = await convert(IMPORTED_INPUT, requestType);
        expect(getRequestBody(requests[0])).to.include('<defs:EchoRequestMsg xmlns:defs="urn:defs">The element or ' +
          'type could not be found defs:EchoRequestMsg</defs:EchoRequestMsg>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'MESSAGE_NOT_FOUND', message: 'The input of operation ' +
            '"Echo" in portType "EchoPortType" references message "defs:EchoRequestMsg", which is not defined. ' +
            `${DEFINED_MESSAGES} The generated XML contains a placeholder. It is expected from wsdl:import ` +
            'location="defs.wsdl", which was not loaded.', portType: 'EchoPortType', operation: 'Echo',
          wsdlMessage: 'defs:EchoRequestMsg' }]);
        }
      });

      it('reports a portType message once for the SOAP 1.1 and SOAP 1.2 bindings that use it', async function () {
        const { result, requests } = await convert(TWO_BINDINGS, requestType);
        expect(requests).to.have.length(2);
        requests.forEach((request) => {
          expect(getRequestBody(request)).to.include('The element or type could not be found tns:EchoInX');
        });
        if (requestType === 'SOAP') {
          expect(result.warnings.map((warning) => { return [warning.code, warning.wsdlMessage]; }))
            .to.deep.equal([['MESSAGE_NOT_FOUND', 'tns:EchoInX']]);
        }
      });

      it('a valid definition has no warning', async function () {
        const { result, requests } = await convert(readRepro('i32-valid.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.include('<tns:Trace xmlns:tns="urn:echo">string</tns:Trace>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });
    });
  });
});

describe('Issue 32: soap:header parts and missing message attributes', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a soap:header part its message lacks gets a placeholder and PART_NOT_FOUND', async function () {
        const { result, requests } = await convert(readRepro('i32-headerPart.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.include('<soap:Header>\n    <nope>The element or type could not be ' +
          'found nope</nope>\n  </soap:Header>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'PART_NOT_FOUND', message: 'The soap:header of the input ' +
            'of operation "Echo" in binding "EchoBinding" references part "nope" of message "tns:Hdr", which has ' +
            'no part of that name. Parts of the message: h. The generated XML contains a placeholder.',
          binding: 'EchoBinding', operation: 'Echo', wsdlMessage: 'tns:Hdr', part: 'nope' }]);
        }
      });

      it('a soap:header or soap:headerfault without a part on a message without parts writes nothing',
        async function () {
          const { result, collection, requests } = await convert(readRepro('i32-headerPartless.wsdl'), requestType),
            body = getRequestBody(requests[0]);
          expect(JSON.stringify(collection)).to.not.include('EMPTY_ELEMENT_BY_DEFAULT');
          expect(body).to.include('<soap:Header>\n    <tns:Trace xmlns:tns="urn:echo">string</tns:Trace>\n' +
            '  </soap:Header>');
          expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal([
            'Echo response', 'Echo fault - EchoError']);
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal(['soap:headerfault', 'soap:header'].map((tag) => {
              return { code: 'PART_NOT_FOUND', message: `The ${tag} of the input of operation "Echo" in binding ` +
                '"EchoBinding" references message "tns:Empty" without a part, and the message has no parts. No ' +
                'header block was written for it.', binding: 'EchoBinding', operation: 'Echo',
              wsdlMessage: 'tns:Empty' };
            }));
          }
        });

      it('an output without a message attribute still gets no example, and is reported', async function () {
        const { result, requests } = await convert(readRepro('i32-noMessageAttribute.wsdl'), requestType);
        expect(getExamples(requests[0]).map((example) => { return example.name; }))
          .to.deep.equal(['Echo fault - EchoError']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'MESSAGE_NOT_FOUND', message: 'The output of operation ' +
            '"Echo" in portType "EchoPortType" has no message attribute, so its message is unknown and nothing is ' +
            'written for it.', portType: 'EchoPortType', operation: 'Echo' }]);
        }
      });

      it('an output and a fault with attributes but no message attribute are treated alike', async function () {
        const { result, collection, requests } = await convert(readRepro('i32-messageAttributeMissing.wsdl'),
          requestType);
        expect(JSON.stringify(collection)).to.not.include('undefined');
        expect(getExamples(requests[0])).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([['output', ''], ['fault', ' "F"']].map(([tag, name]) => {
            return { code: 'MESSAGE_NOT_FOUND', message: `The ${tag}${name} of operation "Echo" in portType ` +
              '"EchoPortType" has no message attribute, so its message is unknown and nothing is written for it.',
            portType: 'EchoPortType', operation: 'Echo' };
          }));
        }
      });

      it('a soap:headerfault without a message attribute is reported and gets no example', async function () {
        const content = readRepro('i32-valid.wsdl').replace('<soap:header message="tns:Hdr" part="h" use="literal"/>',
            '<soap:header message="tns:Hdr" part="h" use="literal"><soap:headerfault part="h" use="literal"/>' +
              '</soap:header>'),
          { result, collection, requests } = await convert(content, requestType);
        expect(JSON.stringify(collection)).to.not.include('undefined');
        expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal([
          'Echo response', 'Echo fault - EchoError']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'MESSAGE_NOT_FOUND', message: 'The soap:headerfault of the ' +
            'input of operation "Echo" in binding "EchoBinding" has no message attribute, so its message is ' +
            'unknown and nothing is written for it.', binding: 'EchoBinding', operation: 'Echo' }]);
        }
      });
    });
  });
});

describe('Issue 32: validateTransaction on the generated collections', function () {
  it('validates the generated requests and examples, placeholders included, with no mismatch', async function () {
    expect(await validateGenerated(readRepro('i32-valid.wsdl'))).to.deep.equal([['POST soap Echo', []],
      ['response', []], ['response', []]]);
    for (const fileName of ['i32.wsdl', 'i32-input.wsdl', 'i32-output.wsdl', 'i32-fault.wsdl', 'i32-header.wsdl',
      'i32-headerPart.wsdl', 'i32-noMessageAttribute.wsdl', 'i32-messageAttributeMissing.wsdl']) {
      (await validateGenerated(readRepro(fileName))).forEach(([, reasons]) => {
        expect(reasons, fileName).to.deep.equal([]);
      });
    }
  });

  it('validates a header written without the partless soap:header with no mismatch', async function () {
    expect(await validateGenerated(readRepro('i32-headerPartless.wsdl'))).to.deep.equal([['POST soap Echo', []],
      ['response', []], ['response', []]]);
  });
});
