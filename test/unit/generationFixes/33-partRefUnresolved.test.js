const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getBodyContent
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  PART_B_NOT_FOUND = {
    code: 'PART_TYPE_NOT_FOUND',
    message: 'Part "b" of message "EchoIn" references type "tns:Missing", which is not defined in the schema. The ' +
      'generated XML contains a placeholder.',
    wsdlMessage: 'EchoIn',
    part: 'b'
  },
  // HTTP GET and form POST bindings of a message with a part that does not resolve. Inline rather than a repro, as
  // the corpus-wide checks of earlier issues read every repro body as XML, and a form body is not.
  HTTP_BINDINGS = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:http="http://schemas.xmlsoap.org/wsdl/http/"
  xmlns:mime="http://schemas.xmlsoap.org/wsdl/mime/" xmlns:xsd="http://www.w3.org/2001/XMLSchema"
  xmlns:tns="urn:echo" targetNamespace="urn:echo" name="Echo">
  <types>
    <xsd:schema targetNamespace="urn:echo" elementFormDefault="qualified">
      <xsd:element name="EchoResponse"><xsd:complexType><xsd:sequence>
        <xsd:element name="text" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element>
    </xsd:schema>
  </types>
  <message name="GIn"><part name="q" type="xsd:string"/><part name="z" type="tns:Missing"/></message>
  <message name="Out"><part name="parameters" element="tns:EchoResponse"/></message>
  <portType name="GetPT">
    <operation name="Get"><input message="tns:GIn"/><output message="tns:Out"/></operation>
    <operation name="Post"><input message="tns:GIn"/><output message="tns:Out"/></operation>
  </portType>
  <binding name="HttpB" type="tns:GetPT"><http:binding verb="GET"/>
    <operation name="Get"><http:operation location="/get"/><input><http:urlEncoded/></input>
      <output><mime:mimeXml part="parameters"/></output></operation>
  </binding>
  <binding name="HttpP" type="tns:GetPT"><http:binding verb="POST"/>
    <operation name="Post"><http:operation location="/post"/>
      <input><mime:content type="application/x-www-form-urlencoded"/></input>
      <output><mime:mimeXml part="parameters"/></output></operation>
  </binding>
  <service name="S">
    <port name="P" binding="tns:HttpB"><http:address location="http://h/x"/></port>
    <port name="P2" binding="tns:HttpP"><http:address location="http://h/y"/></port>
  </service>
</definitions>`,
  // The same message, unused by any operation and with a part that does not resolve.
  UNUSED_MESSAGE = readRepro('i33.wsdl').replace('<message name="EchoOut">',
    '<message name="Unused"><part name="x" type="tns:Nowhere"/><part name="y" element="tns:Nothing"/></message>\n' +
    '  <message name="EchoOut">'),
  // A single-part soap:header message whose element is not declared.
  HEADER_ELEMENT_MISSING = readRepro('i33-elementPart.wsdl')
    .replace('<part name="parameters" element="tns:EchoRequestX"/>',
      '<part name="parameters" element="tns:EchoRequest"/>')
    .replace('<message name="EchoOut">', '<message name="Hdr"><part name="h" element="tns:Trace"/></message>\n' +
      '  <message name="EchoOut">')
    .replace('<input><soap:body use="literal"/></input>',
      '<input><soap:header message="tns:Hdr" part="h" use="literal"/><soap:body use="literal"/></input>');

/**
 * Converts a WSDL and returns its requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, requests }
 */
async function convert(content, requestType) {
  const { result } = await convertWsdl(content, { requestType });
  return { result, requests: getRequests(getCollection(result)) };
}

/**
 * Returns a request by name
 * @param {Array} requests the requests
 * @param {string} name the request name
 * @returns {object} the first request of that name
 */
function getRequest(requests, name) {
  return requests.find((request) => { return request.name === name; });
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests and examples against it
 * @param {string} content the WSDL text
 * @param {function} edit changes a generated request before it is validated
 * @returns {Promise<Array>} the mismatch reasons of each request and response
 */
function validateGenerated(content, edit = (item) => { return item; }) {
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
        schemaPack.validateTransaction(getRequests(getCollection(conversion)).map(edit), (error, result) => {
          if (error) {
            return reject(error);
          }
          resolve([].concat(...Object.values(result.requests).map((request) => {
            return [].concat(...request.endpoints.map((endpoint) => {
              return [endpoint.mismatches.map((mismatch) => { return mismatch.reason; })]
                .concat(Object.values(endpoint.responses).map((response) => {
                  return response.mismatches.map((mismatch) => { return mismatch.reason; });
                }));
            }));
          })));
        });
      });
    });
  });
}

describe('Issue 33: a message part that does not resolve keeps its place and is reported', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a multi-part rpc message keeps the unresolved type= part as a placeholder accessor (t4)', async function () {
        const { result, requests } = await convert(readRepro('i33.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal('    <Echo>\n      <a>string</a>\n' +
          '      <b>The element or type could not be found tns:Missing</b>\n    </Echo>');
        if (requestType === 'SOAP') {
          // Part a is a built-in, which is never reported, and the placeholder is not an ELEMENT_NOT_FOUND too.
          expect(result.warnings).to.deep.equal([PART_B_NOT_FOUND]);
        }
      });

      it('a single type= part that does not resolve becomes a placeholder accessor (t3)', async function () {
        const { result, requests } = await convert(readRepro('i33-typePart.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal('    <Echo>\n      <parameters>The element or ' +
          'type could not be found tns:EchoTypeX</parameters>\n    </Echo>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'PART_TYPE_NOT_FOUND', message: 'Part "parameters" of ' +
            'message "EchoIn" references type "tns:EchoTypeX", which is not defined in the schema. The generated ' +
            'XML contains a placeholder.', wsdlMessage: 'EchoIn', part: 'parameters' }]);
        }
      });

      it('a single element part keeps its placeholder and is reported (r5)', async function () {
        const { result, requests } = await convert(readRepro('i33-elementPart.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal('    <tns:EchoRequestX xmlns:tns="urn:echo">' +
          'The element or type could not be found tns:EchoRequestX</tns:EchoRequestX>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'PART_ELEMENT_NOT_FOUND', message: 'The input message ' +
            '"tns:EchoIn" of operation "Echo" has a part whose schema element "EchoRequestX" is not defined. The ' +
            'generated XML contains a placeholder.', operation: 'Echo', wsdlMessage: 'tns:EchoIn' }]);
        }
      });

      it('an unprefixed part type resolves in the default namespace', async function () {
        const { result, requests } = await convert(readRepro('i33-unprefixed.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal('    <Echo xmlns:tns="urn:echo">\n' +
          '      <a>string</a>\n      <b>\n        <tns:text>string</tns:text>\n      </b>\n    </Echo>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('a part whose type the schema conversion left out is not reported as undefined', async function () {
        const { result, requests } = await convert(readRepro('i33-schemaSkipped.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal('    <rpc:Quote xmlns:rpc="urn:echo">\n' +
          '      <customer>The element or type could not be found tns:Address</customer>\n' +
          '      <other>The element or type could not be found tns:Missing</other>\n' +
          '      <count>100</count>\n    </rpc:Quote>');
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => { return warning.code === 'XSD_COMPONENT_SKIPPED'; }))
            .to.have.length(1);
          expect(result.warnings.filter((warning) => { return warning.code.startsWith('PART_'); })).to.deep.equal([
            { code: 'PART_TYPE_NOT_FOUND', message: 'Part "customer" of message "QuoteIn" references type ' +
              '"tns:Address", which is declared in wsdl:types but could not be converted (see ' +
              'XSD_COMPONENT_SKIPPED). The generated XML contains a placeholder.', wsdlMessage: 'QuoteIn',
            part: 'customer' },
            { code: 'PART_TYPE_NOT_FOUND', message: 'Part "other" of message "QuoteIn" references type ' +
              '"tns:Missing", which is not defined in the schema. The generated XML contains a placeholder.',
            wsdlMessage: 'QuoteIn', part: 'other' }
          ]);
        }
      });

      it('document-literal element parts, in the Body and in a soap:header, keep their placeholders',
        async function () {
          const { result, requests } = await convert(readRepro('i33-documentParts.wsdl'), requestType),
            body = getRequestBody(requests[0]);
          expect(body).to.include('<soap:Header>\n' +
            '    <tns:Auth xmlns:tns="urn:ord">The element or type could not be found tns:Auth</tns:Auth>\n' +
            '    <tns:Trace xmlns:tns="urn:ord">The element or type could not be found tns:Trace</tns:Trace>\n' +
            '  </soap:Header>');
          expect(getBodyContent(body)).to.equal('    <tns:OrderId xmlns:tns="urn:ord">string</tns:OrderId>\n' +
            '    <tns:Options xmlns:tns="urn:ord">The element or type could not be found tns:Options</tns:Options>');
          if (requestType === 'SOAP') {
            // Header parts are reported where the headers are read, the Body parts once the operation is complete.
            expect(result.warnings).to.deep.equal([
              { code: 'PART_ELEMENT_NOT_FOUND', message: 'Part "auth" of message "LookupRequest" references ' +
                'element "tns:Auth", which is not defined in the schema. The generated XML contains a placeholder.',
              wsdlMessage: 'LookupRequest', part: 'auth' },
              { code: 'PART_ELEMENT_NOT_FOUND', message: 'The soap:header message "tns:TraceHeader" of operation ' +
                '"Lookup" has a part whose schema element "Trace" is not defined. The generated XML contains a ' +
                'placeholder.', binding: 'OrderBinding', operation: 'Lookup', wsdlMessage: 'tns:TraceHeader' },
              { code: 'PART_ELEMENT_NOT_FOUND', message: 'Part "options" of message "LookupRequest" references ' +
                'element "tns:Options", which is not defined in the schema. The generated XML contains a placeholder.',
              wsdlMessage: 'LookupRequest', part: 'options' }
            ]);
          }
        });

      it('a single-part soap:header message whose element is missing is reported with its binding',
        async function () {
          const { result, requests } = await convert(HEADER_ELEMENT_MISSING, requestType);
          expect(getRequestBody(requests[0])).to.include('<tns:Trace xmlns:tns="urn:echo">The element or type ' +
            'could not be found tns:Trace</tns:Trace>');
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([{ code: 'PART_ELEMENT_NOT_FOUND', message: 'The soap:header ' +
              'message "tns:Hdr" of operation "Echo" has a part whose schema element "Trace" is not defined. The ' +
              'generated XML contains a placeholder.', binding: 'EchoBinding', operation: 'Echo',
            wsdlMessage: 'tns:Hdr' }]);
          }
        });

      it('a message that no operation uses is not reported', async function () {
        const { result } = await convert(UNUSED_MESSAGE, requestType);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([PART_B_NOT_FOUND]);
        }
      });

      it('only the parts the binding writes are reported: soap:body parts=, MIME attachments, headers',
        async function () {
          const bodyParts = await convert(readRepro('i33-bodyParts.wsdl'), requestType),
            unwritten = await convert(readRepro('i33-unwrittenParts.wsdl'), requestType),
            [request] = unwritten.requests;
          // parts="a" leaves b out of the Echo Body.
          expect(getBodyContent(getRequestBody(getRequest(bodyParts.requests, 'Echo'))))
            .to.equal('    <rpc:Echo xmlns:rpc="urn:echo">\n      <a>string</a>\n    </rpc:Echo>');
          // A literal type= header block is qualified with its type's namespace, as a resolved one is.
          expect(getRequestBody(request)).to.include('<tns:h2 xmlns:tns="urn:echo">The element or type could not ' +
            'be found tns:HdrMissing</tns:h2>');
          expect(getExamples(request).map((example) => { return example.name; })).to.deep.equal(['Echo response',
            'Echo header fault - x', 'Echo header fault - HFElem']);
          if (requestType === 'SOAP') {
            expect(bodyParts.result.warnings.map((warning) => { return [warning.wsdlMessage, warning.part]; }))
              .to.deep.equal([['EncIn', 'c'], ['EncIn', 'd']]);
            // The attachment part att is left out, and so is b of message EchoIn.
            expect(unwritten.result.warnings.map((warning) => { return [warning.wsdlMessage, warning.part]; }))
              .to.deep.equal([['HF', 'x'], ['HF', 'y'], ['Hdr', 'h2'], ['In', 'meta']]);
          }
        });

      it('HTTP binding URL and form parameters leave out a part that does not resolve', async function () {
        const { result, requests } = await convert(HTTP_BINDINGS, requestType),
          get = getRequest(requests, 'Get'),
          post = getRequest(requests, 'Post');
        if (requestType === 'SOAP') {
          expect(get.url).to.equal('{{PBaseUrl}}/x/get?q=string');
          expect(post.body).to.deep.equal({ type: 'urlencoded', content: [{ key: 'q', value: 'string' }] });
          expect(result.warnings).to.deep.equal([{ code: 'PART_TYPE_NOT_FOUND', message: 'Part "z" of message "GIn" ' +
            'references type "tns:Missing", which is not defined in the schema. It is left out of URL and form ' +
            'parameters, and XML contains a placeholder.', wsdlMessage: 'GIn', part: 'z' }]);
        }
        else {
          expect(get.request.url.query).to.deep.equal([{ key: 'q', value: 'string' }]);
          expect(post.request.body.urlencoded.map((param) => { return [param.key, param.value]; }))
            .to.deep.equal([['q', 'string']]);
        }
      });

      it('a WSDL 2.0 wsoap:header whose element is not declared is reported', async function () {
        const { result, requests } = await convert(readRepro('i33-wsdl20Header.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.include('<tns:authToken xmlns:tns="urn:acme" soap:mustUnderstand="1">' +
          'The element or type could not be found tns:authToken</tns:authToken>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'ELEMENT_NOT_FOUND', message: 'The element authToken in the ' +
            'header of operation place could not be resolved from the schema (tns:authToken), so the generated XML ' +
            'contains a placeholder.', operation: 'place', binding: 'b', part: 'header', element: 'authToken' }]);
        }
      });
    });
  });
});

describe('Issue 33: fixtures', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('axis1 echoMap keeps its xml-soap:Map accessor as a placeholder', async function () {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          echoMap = getRequest(getRequests(getCollection(result)), 'echoMap');
        expect(getRequestBody(echoMap)).to.include('<input>The element or type could not be found xml-soap:Map' +
          '</input>');
        expect(getExamples(echoMap)[0].body).to.include('<return>The element or type could not be found ' +
          'xml-soap:Map</return>');
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => { return warning.code.startsWith('PART_'); }))
            .to.deep.equal([['input', 'echoMapRequest'], ['return', 'echoMapResponse']].map(([part, message]) => {
              return { code: 'PART_TYPE_NOT_FOUND', message: `Part "${part}" of message "${message}" references type ` +
                '"xml-soap:Map", which is not defined in the schema. The generated XML contains a placeholder.',
              wsdlMessage: message, part };
            }));
        }
      });

      it('an unresolvable rpc part is written instead of dropped (issue 22 step 8)', async function () {
        const { result, requests } = await convert(readRepro('i22-unresolvedPart.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.include('<map>The element or type could not be found apachesoap:Map' +
          '</map>');
        if (requestType === 'SOAP') {
          expect(result.warnings.map((warning) => { return [warning.code, warning.part]; }))
            .to.deep.equal([['PART_TYPE_NOT_FOUND', 'map']]);
        }
      });

      it('envelope-styles converts its schema, so no part is reported and no wrapper is empty', async function () {
        const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
          requests = getRequests(getCollection(result));
        requests.forEach((request) => {
          expect(getRequestBody(request), request.name).to.not.match(/<(PlaceOrderRequest|LookupRequest)\/>/);
        });
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => { return warning.code.startsWith('PART_'); }))
            .to.deep.equal([]);
        }
      });
    });
  });
});

describe('Issue 33: validateTransaction on the generated collections', function () {
  it('validates resolved and placeholder rpc accessors with no mismatch', async function () {
    for (const fileName of ['i33.wsdl', 'i33-typePart.wsdl', 'i33-unprefixed.wsdl', 'i33-schemaSkipped.wsdl']) {
      (await validateGenerated(readRepro(fileName))).forEach((reasons) => {
        expect(reasons, fileName).to.deep.equal([]);
      });
    }
  });

  it('validates document-literal Body, header and header fault placeholders with no mismatch', async function () {
    for (const fileName of ['i33-elementPart.wsdl', 'i33-documentParts.wsdl', 'i33-wsdl20Header.wsdl',
      'i33-bodyParts.wsdl', 'i33-unwrittenParts.wsdl', 'i25-headerFaultMissing.wsdl']) {
      const reasons = await validateGenerated(readRepro(fileName));
      expect(reasons, fileName).to.not.be.empty;
      reasons.forEach((found) => { expect(found, fileName).to.deep.equal([]); });
    }
  });

  it('requires a placeholder part in a document Body, as it requires an rpc accessor', async function () {
    const edit = (pattern) => {
      return (item) => {
        item.request.body.raw = item.request.body.raw.replace(pattern, '');
        return item;
      };
    };
    expect((await validateGenerated(readRepro('i33-documentParts.wsdl'),
      edit(/\s*<tns:Options[^\n]*<\/tns:Options>/)))[0]).to.deep.equal(['The request body didn\'t match the ' +
      'specified schema']);
    expect((await validateGenerated(readRepro('i33.wsdl'), edit(/\s*<b>[^\n]*<\/b>/)))[0]).to.deep.equal([
      'The request body didn\'t match the specified schema']);
  });
});
