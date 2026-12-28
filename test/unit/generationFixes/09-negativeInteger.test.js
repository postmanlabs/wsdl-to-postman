const expect = require('chai').expect,
  { DOMParser } = require('@xmldom/xmldom'),
  { Xsd2JsonSchema } = require('../../../assets/xsd2jsonschemafaker'),
  { getValueExample, withDeterministicExamples } = require('../../../lib/utils/knownTypes'),
  { Element } = require('../../../lib/WSDLObject'),
  {
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getBodyContent
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  ITERATIONS = 1000,
  CONVERSIONS = 20,
  // Bounds of the fields of i9-numericBounds.wsdl, as the XSD facets give them.
  FIELD_BOUNDS = {
    nonPositive: { maximum: 0 },
    belowMinusFive: { minimum: -2147483648, maximum: -5 },
    belowTwo: { minimum: -10, maximum: 1 },
    atMostZero: { minimum: -2147483648, maximum: 0 },
    positive: { minimum: 10, maximum: 50 }
  };

/**
 * Replaces Math.random with a seeded generator (mulberry32) so a failing sample can be reproduced
 * @param {number} seed the seed
 * @returns {function} restores Math.random
 */
function seedRandom(seed) {
  const random = Math.random;
  let state = seed;
  Math.random = () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => { Math.random = random; };
}

/**
 * Converts a repro while recording every console.error call, and returns its first request body
 * @param {string} fileName the repro file name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, envelope, consoleErrors }
 */
async function convertRepro(fileName, requestType) {
  const consoleError = console.error,
    consoleErrors = [];
  console.error = (...args) => { consoleErrors.push(args); };
  try {
    const { result } = await convertWsdl(readRepro(fileName), { requestType });
    return { result, envelope: getRequestBody(getRequests(getCollection(result))[0]), consoleErrors };
  }
  finally {
    console.error = consoleError;
  }
}

/**
 * Returns the text of every urn:n field of an envelope, keyed by local name
 * @param {string} envelope the envelope
 * @returns {object} the values
 */
function getFieldValues(envelope) {
  const values = {};
  Array.from(new DOMParser().parseFromString(envelope, 'text/xml').getElementsByTagNameNS('urn:n', '*'))
    .forEach((node) => { values[node.localName] = node.textContent; });
  return values;
}

/**
 * Returns a numeric element with the given bounds
 * @param {object} bounds { minimum, maximum }
 * @returns {Element} the element
 */
function createNumericElement(bounds) {
  const element = new Element();
  element.type = 'integer';
  Object.assign(element, bounds);
  return element;
}

/**
 * Asserts that a sample is an integer within bounds
 * @param {*} value the sample, a number or the text of an element
 * @param {object} bounds { minimum, maximum }
 * @returns {undefined} nothing
 */
function expectIntegerWithin(value, bounds) {
  expect(String(value)).to.match(/^-?\d+$/);
  if (bounds.minimum !== undefined) {
    expect(Number(value)).to.be.at.least(bounds.minimum);
  }
  expect(Number(value)).to.be.at.most(bounds.maximum);
}

describe('Issue 9: an xsd:negativeInteger element', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('converts, and neg is an integer <= -1', async function() {
        const { result, envelope } = await convertRepro('i9.wsdl', requestType),
          content = getBodyContent(envelope);
        expect(content).to.match(new RegExp('^    <tns:Go xmlns:tns="urn:n">\\n' +
          '      <tns:neg>-?\\d+</tns:neg>\\n' +
          '      <tns:name>string</tns:name>\\n' +
          '    </tns:Go>$'));
        expect(content).to.not.include('could not be found');
        expectIntegerWithin(getFieldValues(envelope).neg, { maximum: -1 });
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('does not log a schema conversion error', async function() {
        const { consoleErrors } = await convertRepro('i9.wsdl', requestType);
        expect(consoleErrors).to.deep.equal([]);
      });
    });
  });

  it('gives the sample -1 in SOAP mode', async function() {
    const { envelope } = await convertRepro('i9.wsdl', 'SOAP');
    expect(getBodyContent(envelope)).to.equal([
      '    <tns:Go xmlns:tns="urn:n">',
      '      <tns:neg>-1</tns:neg>',
      '      <tns:name>string</tns:name>',
      '    </tns:Go>'
    ].join('\n'));
  });

  it('gives the sample -1 in HTTP mode when Math.random returns 0', async function() {
    const random = Math.random;
    Math.random = () => { return 0; };
    try {
      const { envelope } = await convertRepro('i9.wsdl', 'HTTP');
      expect(getFieldValues(envelope).neg).to.equal('-1');
    }
    finally {
      Math.random = random;
    }
  });
});

describe('Issue 9: local patch of BuiltInTypeConverter.negativeInteger (assets/PATCHES.md)', function() {
  it('converts negativeInteger to a draft-07 integer with maximum -1', function() {
    const xs2js = new Xsd2JsonSchema(),
      schema = readRepro('i9.wsdl').match(/<xsd:schema[\s\S]*<\/xsd:schema>/)[0]
        .replace('<xsd:schema', '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:n"'),
      converted = xs2js.processAllSchemas({ schemas: { 'schema_0.xsd': schema } }),
      go = converted['schema_0.xsd'].getJsonSchema().definitions.Go;
    expect(go.properties.neg).to.deep.equal({ type: 'integer', maximum: -1 });
  });
});

describe('Issue 9: numeric samples below the default range (minimal part of issue 19)', function() {
  it('give the bound nearest to the default range in SOAP mode', async function() {
    const { result, envelope } = await convertRepro('i9-numericBounds.wsdl', 'SOAP');
    expect(result.warnings).to.deep.equal([]);
    expect(getBodyContent(envelope)).to.equal([
      '    <tns:Go xmlns:tns="urn:n">',
      '      <tns:nonPositive>0</tns:nonPositive>',
      '      <tns:belowMinusFive>-5</tns:belowMinusFive>',
      '      <tns:belowTwo>1</tns:belowTwo>',
      '      <tns:atMostZero>0</tns:atMostZero>',
      '      <tns:positive>10</tns:positive>',
      '    </tns:Go>'
    ].join('\n'));
  });

  it('stay within the bounds in HTTP mode', async function() {
    const restoreRandom = seedRandom(9);
    try {
      for (let iteration = 0; iteration < CONVERSIONS; iteration++) {
        const { envelope } = await convertRepro('i9-numericBounds.wsdl', 'HTTP'),
          values = getFieldValues(envelope);
        Object.keys(FIELD_BOUNDS).forEach((field) => {
          expectIntegerWithin(values[field], FIELD_BOUNDS[field]);
        });
      }
    }
    finally {
      restoreRandom();
    }
  });

  [
    { name: 'maximum -1 (negativeInteger)', bounds: { maximum: -1 }, deterministic: -1 },
    { name: 'maximum 0 (nonPositiveInteger)', bounds: { maximum: 0 }, deterministic: 0 },
    { name: 'maximum -5 with the xsd:int minimum', bounds: { minimum: -2147483648, maximum: -5 }, deterministic: -5 },
    { name: 'minimum -10 and maximum 1', bounds: { minimum: -10, maximum: 1 }, deterministic: 1 },
    { name: 'minimum -3 and maximum -1', bounds: { minimum: -3, maximum: -1 }, deterministic: -1 },
    { name: 'minimum 0 and maximum 0', bounds: { minimum: 0, maximum: 0 }, deterministic: 0 },
    { name: 'minimum 10 and maximum 50 (unchanged)', bounds: { minimum: 10, maximum: 50 }, deterministic: 10 }
  ].forEach(({ name, bounds, deterministic }) => {
    it(`${name}: deterministic sample ${deterministic}, random samples within bounds`, function() {
      const element = createNumericElement(bounds),
        restoreRandom = seedRandom(19),
        samples = new Set();
      expect(withDeterministicExamples(() => { return getValueExample(element); })).to.equal(deterministic);
      try {
        for (let iteration = 0; iteration < ITERATIONS; iteration++) {
          const sample = getValueExample(element);
          expectIntegerWithin(sample, bounds);
          samples.add(sample);
        }
      }
      finally {
        restoreRandom();
      }
      // A single sample would mean the random range collapsed to one bound.
      if (bounds.minimum !== bounds.maximum) {
        expect(samples.size).to.be.above(1);
      }
    });
  });

  it('keeps a non-integer maximum with no integer in range', function() {
    const element = createNumericElement({ minimum: 0.1, maximum: 0.5 });
    element.type = 'decimal';
    expect(withDeterministicExamples(() => { return getValueExample(element); })).to.equal(0.5);
    expect(getValueExample(element)).to.equal(0.5);
  });
});
