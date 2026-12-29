const expect = require('chai').expect,
  libxmljs = require('libxmljs2'),
  fs = require('fs'),
  path = require('path'),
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
  XSD_NAMESPACE = 'http://www.w3.org/2001/XMLSchema',
  USER_SPEC = path.join(__dirname, '../../data/generationFixes/userSpec/user.wsdl'),
  // The xsd:dateTime lexical form (XML Schema Part 2 section 3.2.7).
  DATE_TIME = new RegExp('^-?\\d{4,}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d' +
    '(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})?$'),
  // XML Schema Part 2 sections 3.2 and 3.3, plus the anyType and anySimpleType ur-types.
  BUILT_INS = ['anyType', 'anySimpleType', 'string', 'boolean', 'decimal', 'float', 'double', 'duration',
    'dateTime', 'time', 'date', 'gYearMonth', 'gYear', 'gMonthDay', 'gDay', 'gMonth', 'hexBinary', 'base64Binary',
    'anyURI', 'QName', 'NOTATION', 'normalizedString', 'token', 'language', 'NMTOKEN', 'NMTOKENS', 'Name', 'NCName',
    'ID', 'IDREF', 'IDREFS', 'ENTITY', 'ENTITIES', 'integer', 'nonPositiveInteger', 'negativeInteger', 'long', 'int',
    'short', 'byte', 'nonNegativeInteger', 'unsignedLong', 'unsignedInt', 'unsignedShort', 'unsignedByte',
    'positiveInteger'],
  // Their values name declarations an envelope cannot carry (a DTD's unparsed entities, a schema's notations).
  UNCHECKABLE = ['NOTATION', 'ENTITY', 'ENTITIES'],
  // The Axis interop operations whose only part was dropped, with the part.
  AXIS_OPERATIONS = [['echoBase64', 'inputBase64'], ['echoDate', 'inputDate'], ['echoHexBinary', 'inputHexBinary'],
    ['echoToken', 'inputToken'], ['echoNormalizedString', 'inputNormalizedString'],
    ['echoUnsignedByte', 'inputUnsignedByte'], ['echoNonNegativeInteger', 'inputNonNegativeInteger'],
    ['echoPositiveInteger', 'inputPositiveInteger'], ['echoNonPositiveInteger', 'inputNonPositiveInteger'],
    ['echoNegativeInteger', 'inputNegativeInteger']];

/**
 * Builds an rpc/literal WSDL whose operations take messages of type= parts
 * @param {object} messages the parts of each message by message name, e.g. { In: '<wsdl:part .../>' }
 * @param {Array} operations [name, input message, output message]
 * @param {string} schema the content of the schema of urn:t
 * @returns {string} the WSDL text
 */
function buildRpcWsdl(messages, operations, schema = '') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
    xmlns:xsd="${XSD_NAMESPACE}" xmlns:tns="urn:t" targetNamespace="urn:t">
  <wsdl:types><xsd:schema targetNamespace="urn:t">${schema}</xsd:schema></wsdl:types>
  ${Object.keys(messages).map((name) => { return `<wsdl:message name="${name}">${messages[name]}</wsdl:message>`; })
    .join('\n  ')}
  <wsdl:portType name="PT">${operations.map(([name, input, output]) => {
    return `<wsdl:operation name="${name}"><wsdl:input message="tns:${input}"/>` +
      `<wsdl:output message="tns:${output}"/></wsdl:operation>`;
  }).join('')}</wsdl:portType>
  <wsdl:binding name="B" type="tns:PT">
    <soap:binding style="rpc" transport="http://schemas.xmlsoap.org/soap/http"/>
    ${operations.map(([name]) => {
    return `<wsdl:operation name="${name}"><soap:operation soapAction="urn:t#${name}"/>` +
      '<wsdl:input><soap:body use="literal" namespace="urn:t"/></wsdl:input>' +
      '<wsdl:output><soap:body use="literal" namespace="urn:t"/></wsdl:output></wsdl:operation>';
  }).join('')}
  </wsdl:binding>
  <wsdl:service name="S"><wsdl:port name="P" binding="tns:B"><soap:address location="http://h/t"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>`;
}

/**
 * Builds a WSDL whose operation Find is bound to HTTP GET (urlEncoded query) and HTTP POST (form body)
 * @param {string} parts the parts of the input message
 * @returns {string} the WSDL text
 */
function buildHttpWsdl(parts) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:http="http://schemas.xmlsoap.org/wsdl/http/"
    xmlns:mime="http://schemas.xmlsoap.org/wsdl/mime/" xmlns:xsd="${XSD_NAMESPACE}" xmlns:tns="urn:h"
    targetNamespace="urn:h">
  <wsdl:message name="FindIn">${parts}</wsdl:message>
  <wsdl:message name="FindOut"><wsdl:part name="ok" type="xsd:boolean"/></wsdl:message>
  <wsdl:portType name="PT"><wsdl:operation name="Find"><wsdl:input message="tns:FindIn"/>
    <wsdl:output message="tns:FindOut"/></wsdl:operation></wsdl:portType>
  <wsdl:binding name="Get" type="tns:PT"><http:binding verb="GET"/>
    <wsdl:operation name="Find"><http:operation location="/Find"/><wsdl:input><http:urlEncoded/></wsdl:input>
      <wsdl:output/></wsdl:operation></wsdl:binding>
  <wsdl:binding name="Post" type="tns:PT"><http:binding verb="POST"/>
    <wsdl:operation name="Find"><http:operation location="/Find"/>
      <wsdl:input><mime:content type="application/x-www-form-urlencoded"/></wsdl:input><wsdl:output/></wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="S"><wsdl:port name="G" binding="tns:Get"><http:address location="http://h/h"/></wsdl:port>
    <wsdl:port name="F" binding="tns:Post"><http:address location="http://h/h"/></wsdl:port></wsdl:service>
</wsdl:definitions>`;
}

/**
 * Returns the request and first example envelopes of the request with a name
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @returns {object} { request, response } the envelopes
 */
function getEnvelopes(result, name) {
  const item = getRequests(getCollection(result)).find((candidate) => { return candidate.name === name; }),
    examples = getExamples(item);
  return { request: getRequestBody(item), response: examples.length > 0 ? examples[0].body : undefined };
}

/**
 * Returns the accessors of the rpc wrapper of an envelope
 * @param {string} envelope the envelope text
 * @returns {Array} [name, value] of each element child of the wrapper, in order
 */
function getAccessors(envelope) {
  const elements = (node) => { return node.childNodes().filter((child) => { return child.type() === 'element'; }); },
    body = elements(libxmljs.parseXml(envelope.replace(/^\s+/, '')).root()).find((node) => {
      return node.name() === 'Body';
    });
  return elements(elements(body)[0]).map((node) => { return [node.name(), node.text()]; });
}

/**
 * Tells whether a value is in the lexical space of an XSD built-in, as libxml validates it
 * @param {string} value the value
 * @param {string} type the built-in's local name
 * @returns {boolean} true when valid
 */
function isValidBuiltInValue(value, type) {
  const schema = libxmljs.parseXml(`<xs:schema xmlns:xs="${XSD_NAMESPACE}"><xs:element name="v" type="xs:${type}"/>` +
    '</xs:schema>');
  return libxmljs.parseXml(`<v>${value}</v>`).validate(schema);
}

/**
 * Validates v2.1 requests against a WSDL
 * @param {string} content the WSDL text
 * @param {Array} items the requests
 * @param {object} options validation options
 * @returns {Promise<object>} the validation result
 */
function validateItems(content, items, options = {}) {
  return new Promise((resolve, reject) => {
    new SchemaPack({ type: 'string', data: content }, { requestType: 'HTTP', ...options }).validateTransaction(items,
      (error, validation) => { return error ? reject(error) : resolve(validation); });
  });
}

/**
 * Validates the v2.1 form body of the HTTP POST request of a WSDL built by buildHttpWsdl with one value changed
 * @param {string} content the WSDL text
 * @param {string} key the form parameter to change
 * @param {Array} values the values to validate, one request each
 * @returns {Promise<Array>} the request mismatches of each value
 */
async function validateFormValues(content, key, values) {
  const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
    post = getRequests(getCollection(result)).find((item) => { return item.request.method === 'POST'; }),
    items = values.map((value, index) => {
      return { ...post, id: `${post.id}-${index}`, response: [], request: { ...post.request,
        body: { ...post.request.body, urlencoded: post.request.body.urlencoded.map((param) => {
          return param.key === key ? { ...param, value } : param;
        }) } } };
    }),
    validation = await validateItems(content, items);
  return items.map((item) => {
    const endpoints = validation.requests[item.id].endpoints;
    expect(endpoints).to.have.length(1);
    return endpoints[0].mismatches;
  });
}

/**
 * Validates a request body in place of the one generated for an operation
 * @param {string} content the WSDL text
 * @param {string} name the operation name
 * @param {Function} edit returns the body to validate from the generated one
 * @param {object} options validation options
 * @returns {Promise<object>} the validated endpoint
 */
async function validateEditedBody(content, name, edit, options = {}) {
  const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
    request = getRequests(getCollection(result)).find((item) => { return item.name === name; }),
    edited = { ...request, response: [], request: { ...request.request, body: { ...request.request.body,
      raw: edit(request.request.body.raw) } } };
  return (await validateItems(content, [edited], options)).requests[request.id].endpoints[0];
}

describe('Issue 22: message parts typed with XSD built-ins', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('keeps the dateTime, base64Binary and anyType parts of t5 in declaration order (i22)', async function () {
        const { result } = await convertWsdl(readRepro('i22.wsdl'), { requestType }),
          { request } = getEnvelopes(result, 'Echo'),
          accessors = getAccessors(request);
        expect(request).to.include('<when>').and.include('<blob>').and.include('<any>');
        expect(accessors.map(([name]) => { return name; })).to.deep.equal(['text', 'when', 'blob', 'any']);
        expect(accessors[1][1]).to.match(/^\d{4}-\d{2}-\d{2}T/);
        if (requestType === 'SOAP') {
          // The operation-named wrapper is issue 21's; the samples are those of the parallel write-up (22b).
          expect(getBodyContent(request)).to.equal(['    <rpc:Echo xmlns:rpc="urn:echo">',
            '      <text>string</text>', '      <when>2000-01-01T00:00:00.000Z</when>',
            '      <blob>Y29udGVudA==</blob>', '      <any>string</any>', '    </rpc:Echo>'].join('\n'));
          expect(result.warnings.filter((warning) => { return warning.code === 'PART_TYPE_NOT_FOUND'; }))
            .to.deep.equal([]);
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          expect(accessors.slice(2)).to.deep.equal([['blob', 'Y29udGVudA=='], ['any', 'string']]);
          expect(accessors[1][1]).to.match(DATE_TIME);
        }
      });

      it('writes every part of the 22b repro with a value of its type, the user type tns:date as itself (i22b)',
        async function () {
          const { result } = await convertWsdl(readRepro('i22b.wsdl'), { requestType }),
            { request, response } = getEnvelopes(result, 'Store'),
            accessors = new Map(getAccessors(request));
          expect([...accessors.keys()]).to.deep.equal(['data', 'when', 'link', 'count', 'neg', 'dur', 'day']);
          expect(accessors.get('data')).to.match(/^[A-Za-z0-9+/]+=*$/);
          expect(accessors.get('when')).to.match(DATE_TIME);
          expect(accessors.get('dur')).to.match(/^P\d+D$/);
          expect(Number(accessors.get('neg'))).to.be.at.most(-1);
          expect(accessors.get('day')).to.equal('TODAY');
          expect(getAccessors(response)).to.deep.equal([['ok', 'true']]);
          if (requestType === 'SOAP') {
            // <count> is 100, not the spec's 2: a built-in int part samples with xsd2jsonschema's bounds (issue 21).
            expect(getBodyContent(request)).to.equal(['    <rpc:Store xmlns:rpc="urn:b">',
              '      <data>Y29udGVudA==</data>', '      <when>2000-01-01T00:00:00.000Z</when>',
              '      <link>string</link>', '      <count>100</count>', '      <neg>-1</neg>', '      <dur>P1D</dur>',
              '      <day>TODAY</day>', '    </rpc:Store>'].join('\n'));
          }
        });

      it('writes lexically valid durations, g* dates, bytes, hexBinary, time and negative integers (i22-builtins2)',
        async function () {
          const { result } = await convertWsdl(readRepro('i22-builtins2.wsdl'), { requestType }),
            { request, response } = getEnvelopes(result, 'Op'),
            input = new Map(getAccessors(request)),
            output = new Map(getAccessors(response));
          expect(input.get('dur')).to.match(/^P\d+D$/);
          expect(input.get('yr')).to.match(/^\d{4}$/);
          expect(Number(input.get('neg'))).to.be.at.most(-1);
          expect(Number(output.get('np'))).to.be.at.most(0);
          [['dur', 'duration'], ['yr', 'gYear'], ['ym', 'gYearMonth'], ['by', 'byte'], ['ub', 'unsignedByte'],
            ['hx', 'hexBinary'], ['tm', 'time'], ['neg', 'negativeInteger']].forEach(([name, type]) => {
            expect(isValidBuiltInValue(input.get(name), type), `${name}: ${input.get(name)}`).to.equal(true);
          });
          [['md', 'gMonthDay'], ['dd', 'gDay'], ['mm', 'gMonth'], ['np', 'nonPositiveInteger'], ['tok', 'token'],
            ['qn', 'QName'], ['any', 'anySimpleType']].forEach(([name, type]) => {
            expect(isValidBuiltInValue(output.get(name), type), `${name}: ${output.get(name)}`).to.equal(true);
          });
          if (requestType === 'SOAP') {
            expect(getBodyContent(request)).to.equal(['    <rpc:Op xmlns:rpc="urn:b">', '      <dur>P1D</dur>',
              '      <yr>2000</yr>', '      <ym>2000-01</ym>', '      <by>100</by>', '      <ub>100</ub>',
              '      <hx>636f6e74656e74</hx>', '      <tm>07:34:57</tm>', '      <neg>-1</neg>', '    </rpc:Op>']
              .join('\n'));
            expect(getAccessors(response)).to.deep.equal([['md', '--01-01'], ['dd', '---01'], ['mm', '--01'],
              ['np', '0'], ['tok', 'string'], ['qn', 'string'], ['any', 'string']]);
          }
        });

      it('resolves unprefixed type QNames against the default namespace of the message or part (i22-unprefixed)',
        async function () {
          const unprefixed = getEnvelopes((await convertWsdl(readRepro('i22-unprefixed.wsdl'), { requestType }))
              .result, 'Store'),
            prefixed = getEnvelopes((await convertWsdl(readRepro('i22b.wsdl'), { requestType })).result, 'Store'),
            accessors = getAccessors(unprefixed.request);
          // 100, not the spec's 2, as in the prefixed repro.
          expect(unprefixed.request).to.include('<count>100</count>').and.include('<data>');
          expect(accessors.map(([name]) => { return name; })).to.deep.equal(getAccessors(prefixed.request)
            .slice(0, 4).map(([name]) => { return name; }));
          expect(accessors[1][1]).to.match(DATE_TIME);
          expect(getAccessors(unprefixed.response).map(([name]) => { return name; })).to.deep.equal(['ok', 'stamp']);
          expect(getAccessors(unprefixed.response)[1][1]).to.match(DATE_TIME);
        });

      it('uses a user type whose local name is a built-in\'s, not the built-in (i22-userdate)', async function () {
        const { result } = await convertWsdl(readRepro('i22-userdate.wsdl'), { requestType }),
          { request } = getEnvelopes(result, 'Get');
        expect(request).to.include('<when>TODAY</when>');
        expect(request.replace(/>\s+</g, '><')).to.include('<box><hi>string</hi></box>');
        expect(request).to.not.include('2000-01-01Z');
        expect(getBodyContent(request)).to.equal(['    <rpc:Get xmlns:rpc="urn:u">', '      <when>TODAY</when>',
          '      <box>', '        <hi>string</hi>', '      </box>', '    </rpc:Get>'].join('\n'));
      });

      it('does not take tns:string for xsd:string when tns declares a type named string', async function () {
        const content = readRepro('i22-userdate.wsdl')
            .replace('<xsd:complexType name="int">', '<xsd:simpleType name="string"><xsd:restriction ' +
              'base="xsd:token"><xsd:enumeration value="LABEL"/></xsd:restriction></xsd:simpleType>' +
              '<xsd:complexType name="int">')
            .replace('<wsdl:part name="box" type="tns:int"/>', '<wsdl:part name="label" type="tns:string"/>' +
              '<wsdl:part name="plain" type="xsd:string"/>'),
          { request } = getEnvelopes((await convertWsdl(content, { requestType })).result, 'Get');
        expect(getAccessors(request)).to.deep.equal([['when', 'TODAY'], ['label', 'LABEL'], ['plain', 'string']]);
      });

      it('gives each emptied Axis interop operation one accessor named after its part', async function () {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType });
        AXIS_OPERATIONS.forEach(([operation, part]) => {
          const { request, response } = getEnvelopes(result, operation),
            input = getAccessors(request),
            output = getAccessors(response);
          expect(input.map(([name]) => { return name; }), operation).to.deep.equal([part]);
          expect(output.map(([name]) => { return name; }), operation).to.deep.equal(['return']);
          expect(isValidBuiltInValue(input[0][1], request.match(/xsi:type="xsd:(\w+)"/)[1]), operation)
            .to.equal(true);
          if (operation === 'echoNegativeInteger') {
            expect(Number(input[0][1])).to.be.at.most(-1);
            expect(Number(output[0][1])).to.be.at.most(-1);
          }
          if (operation === 'echoNonPositiveInteger') {
            expect(Number(input[0][1])).to.be.at.most(0);
            expect(Number(output[0][1])).to.be.at.most(0);
          }
        });
        expect(getEnvelopes(result, 'echoDate').request).to.include('<inputDate');
        expect(getEnvelopes(result, 'echoDate').response).to.include('<return');
      });

      it('keeps the MIME output attachment out of the response Body (user.wsdl DownloadDocument)', async function () {
        const { result } = await convertWsdl(fs.readFileSync(USER_SPEC, 'utf8'), { requestType }),
          item = getRequests(getCollection(result)).find((candidate) => {
            return candidate.name === 'DownloadDocument';
          });
        expect(getExamples(item)[0].body).to.include('DocumentMetadata').and.not.include('<attachment>');
      });

      it('samples every XSD built-in part within its lexical space, in declaration order', async function () {
        const parts = BUILT_INS.map((type) => { return `<wsdl:part name="p_${type}" type="xsd:${type}"/>`; }).join(''),
          content = buildRpcWsdl({ In: parts }, [['Op', 'In', 'In']]);
        for (let run = 0; run < (requestType === 'HTTP' ? 5 : 1); run++) {
          const { request, response } = getEnvelopes((await convertWsdl(content, { requestType })).result, 'Op');
          [request, response].forEach((envelope) => {
            const accessors = getAccessors(envelope);
            expect(accessors.map(([name]) => { return name; })).to.deep.equal(BUILT_INS.map((type) => {
              return `p_${type}`;
            }));
            accessors.forEach(([name, value], index) => {
              if (!UNCHECKABLE.includes(BUILT_INS[index])) {
                expect(isValidBuiltInValue(value, BUILT_INS[index]), `${name}: ${value}`).to.equal(true);
              }
            });
          });
        }
      });

      it('falls back to the built-in for a type whose prefix is not declared, and not for other types',
        async function () {
          const { result } = await convertWsdl(readRepro('i22-unresolvedPart.wsdl'), { requestType }),
            { request } = getEnvelopes(result, 'Put'),
            accessors = new Map(getAccessors(request));
          expect(accessors.get('when')).to.match(DATE_TIME);
          expect(accessors.get('data')).to.equal('Y29udGVudA==');
          // apachesoap:Map is no built-in; what an unresolved part becomes is issue 33's.
          expect(request).to.not.match(/<map>(?!The element or type could not be found)/);
        });

      it('reads an unprefixed type in the WSDL namespace by local name only for the knownTypes', async function () {
        const content = buildRpcWsdl({ In: '<wsdl:part name="a" type="string"/><wsdl:part name="b" type="dateTime"/>' },
            [['Op', 'In', 'In']]).replace('xmlns:wsdl=', 'xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:wsdl='),
          { request } = getEnvelopes((await convertWsdl(content, { requestType })).result, 'Op');
        expect(getAccessors(request)[0]).to.deep.equal(['a', 'string']);
        expect(request).to.not.match(/<b>\d{4}-/);
      });

      it('accepts the XML Schema draft namespaces and SOAP encoding types (i22-legacyNamespaces)', async function () {
        const { result } = await convertWsdl(readRepro('i22-legacyNamespaces.wsdl'), { requestType }),
          { request, response } = getEnvelopes(result, 'Send'),
          accessors = getAccessors(request);
        expect(accessors.map(([name]) => { return name; })).to.deep.equal(['when', 'blob', 'data', 'stamp']);
        expect(accessors[0][1]).to.match(DATE_TIME);
        expect(accessors.slice(1, 3)).to.deep.equal([['blob', '636f6e74656e74'], ['data', 'Y29udGVudA==']]);
        expect(accessors[3][1]).to.match(DATE_TIME);
        expect(request).to.include('<data xsi:type="soapenc:base64">');
        expect(getAccessors(response)).to.deep.equal([['code', '100']]);
      });

      it('takes only XSD 1.0 datatype names for built-ins, not other names xsd2jsonschema converts', async function () {
        const content = buildRpcWsdl({ In: ['schema', 'anyURI_RFC2396', 'anyURI_RFC3986', 'anyAtomicType',
            'dateTimeStamp', 'yearMonthDuration', 'dateTimeDuration'].map((type) => {
            return `<wsdl:part name="p_${type}" type="xsd:${type}"/>`;
          }).join('') + '<wsdl:part name="p_date" type="xsd:date"/>' }, [['Op', 'In', 'In']]),
          { request } = getEnvelopes((await convertWsdl(content, { requestType })).result, 'Op');
        expect(request).to.not.include('default value');
        // What a part of an undefined type becomes is issue 33's; it gets no built-in sample.
        expect(getAccessors(request).filter(([name]) => { return name !== 'p_date'; })
          .filter(([, value]) => { return !value.startsWith('The element or type could not be found'); }))
          .to.deep.equal([]);
        expect(getAccessors(request).find(([name]) => { return name === 'p_date'; })[1])
          .to.match(/^\d{4}-\d{2}-\d{2}Z$/);
      });

      it('samples int parts of the XML Schema draft namespaces and of undeclared prefixes as xsd:int',
        async function () {
          const content = buildRpcWsdl({ In: '<wsdl:part name="a" type="x99:int"/>' +
            '<wsdl:part name="b" type="x00:int"/><wsdl:part name="c" type="lost:int"/>' +
            '<wsdl:part name="d" type="xsd:int"/>' }, [['Op', 'In', 'In']])
              .replace('xmlns:tns=', 'xmlns:x99="http://www.w3.org/1999/XMLSchema" ' +
                'xmlns:x00="http://www.w3.org/2000/10/XMLSchema" xmlns:tns='),
            { request } = getEnvelopes((await convertWsdl(content, { requestType })).result, 'Op');
          expect(getAccessors(request)).to.deep.equal([['a', '100'], ['b', '100'], ['c', '100'], ['d', '100']]);
        });

      it('writes built-in parts of an HTTP binding in the URL and the form body', async function () {
        const httpWsdl = buildHttpWsdl('<wsdl:part name="count" type="xsd:int"/>' +
            '<wsdl:part name="since" type="xsd:dateTime"/><wsdl:part name="year" type="xsd:gYear"/>'),
          { result } = await convertWsdl(httpWsdl, { requestType }),
          [get, post] = getRequests(getCollection(result)),
          query = requestType === 'SOAP' ? new URLSearchParams(get.url.split('?')[1]) :
            new Map(get.request.url.query.map(({ key, value }) => { return [key, value]; })),
          form = new Map((requestType === 'SOAP' ? post.body.content : post.request.body.urlencoded)
            .map(({ key, value }) => { return [key, String(value)]; }));
        [query, form].forEach((values) => {
          expect(values.get('count')).to.match(/^\d+$/);
          expect(values.get('since')).to.match(DATE_TIME);
          expect(values.get('year')).to.match(/^\d{4}$/);
        });
      });
    });
  });

  it('samples a built-in part as an element of that type samples, where that sample is valid (SOAP)',
    async function () {
      // xsd2jsonschema samples elements of these types with invalid or empty values (pre-existing, not parts).
      const ownSamples = ['duration', 'gYearMonth', 'gYear', 'gMonthDay', 'gDay', 'gMonth', 'hexBinary'],
        // Lists are not converted as elements yet.
        lists = ['NMTOKENS', 'IDREFS', 'ENTITIES'],
        types = BUILT_INS.filter((type) => { return !lists.includes(type); }),
        content = buildRpcWsdl({
          In: types.map((type) => { return `<wsdl:part name="p_${type}" type="xsd:${type}"/>`; }).join(''),
          Doc: '<wsdl:part name="d" element="tns:Doc"/><wsdl:part name="pad" type="xsd:string"/>'
        }, [['Op', 'In', 'In'], ['DocOp', 'Doc', 'Doc']], '<xsd:element name="Doc"><xsd:complexType><xsd:sequence>' +
          types.map((type) => { return `<xsd:element name="e_${type}" type="xsd:${type}"/>`; }).join('') +
          '</xsd:sequence></xsd:complexType></xsd:element>'),
        { result } = await convertWsdl(content),
        parts = new Map(getAccessors(getEnvelopes(result, 'Op').request)),
        elements = new Map(libxmljs.parseXml(getEnvelopes(result, 'DocOp').request).find('//*[local-name()="Doc"]/*')
          .map((node) => { return [node.name(), node.text()]; }));
      types.forEach((type) => {
        if (ownSamples.includes(type)) {
          expect(parts.get(`p_${type}`), type).to.not.equal(elements.get(`e_${type}`));
        }
        else {
          expect(parts.get(`p_${type}`), type).to.equal(elements.get(`e_${type}`));
        }
      });
    });

  it('gives the same samples on every SOAP conversion', async function () {
    const first = (await convertWsdl(readRepro('i22-builtins2.wsdl'))).result,
      second = (await convertWsdl(readRepro('i22-builtins2.wsdl'))).result;
    expect(getEnvelopes(second, 'Op')).to.deep.equal(getEnvelopes(first, 'Op'));
  });

  it('reports no warning for the repros (SOAP)', async function () {
    for (const file of ['i22.wsdl', 'i22b.wsdl', 'i22-builtins2.wsdl', 'i22-unprefixed.wsdl', 'i22-userdate.wsdl',
      'i22-legacyNamespaces.wsdl']) {
      expect((await convertWsdl(readRepro(file))).result.warnings, file).to.deep.equal([]);
    }
  });
});

describe('Issue 22: generated built-in parts validate against their WSDL', function () {
  ['i22.wsdl', 'i22b.wsdl', 'i22-builtins2.wsdl', 'i22-unprefixed.wsdl', 'i22-userdate.wsdl', 'i22-unresolvedPart.wsdl',
    'i22-legacyNamespaces.wsdl'].forEach((file) => {
    it(`matches every generated request of ${file} to its operation, without a mismatch`, async function () {
      const content = readRepro(file),
        { result } = await convertWsdl(content, { requestType: 'HTTP' }),
        items = getRequests(getCollection(result)),
        validation = await validateItems(content, items, { detailedBlobValidation: true });
      expect(items).to.not.be.empty;
      items.forEach((item) => {
        const endpoints = validation.requests[item.id].endpoints;
        expect(endpoints, item.name).to.have.length(1);
        expect(endpoints[0].mismatches, item.name).to.deep.equal([]);
        Object.values(endpoints[0].responses).forEach((response) => {
          expect(response.mismatches, item.name).to.deep.equal([]);
        });
      });
    });
  });

  it('validates a part that used to be dropped as its built-in (axis1 echoDate)', async function () {
    const content = fs.readFileSync(path.join(__dirname, '../../data/generationFixes/corpus',
        'axis1-interop-rpc-encoded.wsdl'), 'utf8'),
      edit = (body) => { return body.replace(/(<inputDate[^>]*>)[^<]*</, '$1notadate<'); },
      endpoint = await validateEditedBody(content, 'echoDate', edit, { detailedBlobValidation: true });
    expect(endpoint.mismatches).to.deep.equal([{
      property: 'BODY',
      transactionJsonPath: '$.request.body',
      schemaJsonPath: '//definitions//binding[@name="InteropTestSoapBinding"]//operation[@name="echoDate"]',
      reasonCode: 'INVALID_TYPE',
      reason: 'The accessor inputDate is not a valid xsd:dateTime value: "notadate"'
    }]);
  });

  it('reports a part of a built-in type without its accessor', async function () {
    const endpoint = await validateEditedBody(readRepro('i22b.wsdl'), 'Store', (body) => {
      return body.replace(/\s*<dur>[^<]*<\/dur>/, '');
    }, { detailedBlobValidation: true });
    expect(endpoint.mismatches.map((mismatch) => { return [mismatch.reasonCode, mismatch.reason]; }))
      .to.deep.equal([['MISSING_IN_REQUEST', 'The part dur has no accessor dur']]);
  });

  it('does not check the values of NOTATION and ENTITY parts, which name declarations an envelope cannot carry',
    async function () {
      const content = buildRpcWsdl({ In: '<wsdl:part name="n" type="xsd:NOTATION"/>' +
          '<wsdl:part name="e" type="xsd:ENTITY"/><wsdl:part name="es" type="xsd:ENTITIES"/>' +
          '<wsdl:part name="i" type="xsd:int"/>' }, [['Op', 'In', 'In']]),
        endpoint = await validateEditedBody(content, 'Op', (body) => {
          return body.replace('<i>100</i>', '<i>x</i>');
        }, { detailedBlobValidation: true });
      expect(endpoint.mismatches.map((mismatch) => { return mismatch.reason; }))
        .to.deep.equal(['The accessor i is not a valid xsd:int value: "x"']);
    });

  it('checks parts named by every namespace taken as XML Schema as the built-in (1999, undeclared, unprefixed)',
    async function () {
      for (const [declarations, type] of [['xmlns:x99="http://www.w3.org/1999/XMLSchema"', 'x99:dateTime'],
        ['xmlns:x00="http://www.w3.org/2000/10/XMLSchema"', 'x00:dateTime'], ['', 'lost:dateTime'],
        ['', 'dateTime']]) {
        const content = buildRpcWsdl({ In: `<wsdl:part name="v" type="${type}"/>` }, [['Op', 'In', 'In']])
            .replace('xmlns:tns=', `${declarations} xmlns:tns=`),
          endpoint = await validateEditedBody(content, 'Op', (body) => {
            return body.replace(/<v>[^<]*<\/v>/, '<v>BAD</v>');
          }, { detailedBlobValidation: true });
        expect(endpoint.mismatches.map((mismatch) => { return mismatch.reason; }), type)
          .to.deep.equal(['The accessor v is not a valid xsd:dateTime value: "BAD"']);
      }
    });
});

describe('Issue 22: built-in parts of HTTP bindings validate as their built-in', function () {
  const content = buildHttpWsdl(['duration', 'gYear', 'gYearMonth', 'gMonthDay', 'gDay', 'hexBinary', 'byte',
    'unsignedByte', 'negativeInteger', 'nonPositiveInteger', 'positiveInteger', 'nonNegativeInteger', 'int',
    'boolean'].map((type) => { return `<wsdl:part name="p_${type}" type="xsd:${type}"/>`; }).join(''));

  it('validates the generated form body, whose integer and boolean samples are numbers and booleans',
    async function () {
      const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
        post = getRequests(getCollection(result)).find((item) => { return item.request.method === 'POST'; });
      expect(post.request.body.urlencoded.find((param) => { return param.key === 'p_byte'; }).value).to.equal(100);
      expect(post.request.body.urlencoded.find((param) => { return param.key === 'p_boolean'; }).value)
        .to.equal(true);
      expect(await validateFormValues(content, 'p_gYear', ['2000'])).to.deep.equal([[]]);
    });

  [
    ['p_duration', ['P1D', 'P10D', 'P1Y', 'PT1H', 'P1Y2M3DT4H5M6.7S', 'P0D'], ['XP1DX', 'P']],
    ['p_gYear', ['2000', '1999', '0001', '-0044', '12345'], ['x2000x', '0']],
    ['p_gYearMonth', ['1999-05', '2100-01'], ['0-00']],
    ['p_gMonthDay', ['--12-31', '--02-29'], ['--00-00']],
    ['p_gDay', ['---29', '---30', '---31', '---31Z'], ['---00']],
    ['p_hexBinary', ['636f6e74656e74', 'FF', ''], ['0', 'zz', 'abc']],
    ['p_negativeInteger', ['-1', '-1000'], ['0', '5']],
    ['p_unsignedByte', ['0', '255'], ['256', '-1']]
  ].forEach(([key, valid, invalid]) => {
    it(`accepts the values of ${key.slice(2)} and only those`, async function () {
      expect(await validateFormValues(content, key, valid)).to.deep.equal(valid.map(() => { return []; }));
      (await validateFormValues(content, key, invalid)).forEach((mismatches, index) => {
        expect(mismatches.map((mismatch) => { return mismatch.reason; }), invalid[index]).to.deep.equal([
          `The request body needs to be of type xsd:${key.slice(2)}, but we found "${invalid[index]}"`]);
      });
    });
  });

  it('names the XSD type in the mismatch and suggests the sample', async function () {
    const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
      post = getRequests(getCollection(result)).find((item) => { return item.request.method === 'POST'; }),
      edited = { ...post, response: [], request: { ...post.request, body: { ...post.request.body,
        urlencoded: post.request.body.urlencoded.map((param) => {
          return param.key === 'p_duration' ? { ...param, value: 'XP1DX' } : param;
        }) } } },
      [mismatch] = (await validateItems(content, [edited], { suggestAvailableFixes: true })).requests[post.id]
        .endpoints[0].mismatches;
    expect(mismatch.reasonCode).to.equal('INVALID_TYPE');
    expect(mismatch.reason).to.equal('The request body needs to be of type xsd:duration, but we found "XP1DX"');
    expect(mismatch.suggestedFix.suggestedValue.key).to.equal('p_duration');
    expect(mismatch.suggestedFix.suggestedValue.value).to.match(/^P[1-9]D$/);
  });
});
