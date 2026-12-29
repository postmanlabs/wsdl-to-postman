const expect = require('chai').expect,
  { Log } = require('../../../lib/WSDLObject'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection
  } = require('./helpers'),
  DANGLING_BINDING = readRepro('i1.wsdl'),
  CLEAN = DANGLING_BINDING.replace('binding="tns:EchoBindingX"', 'binding="tns:EchoBinding"'),
  DOCUMENTED = CLEAN.replace('<types>', '<documentation>Echoes the text back</documentation>\n  <types>'),
  DIAGNOSTIC_TEXTS = ['could not be found', 'Using default instead', 'Unnamed', 'undefined'];

/**
 * Returns the collection description of a v3 or v2.1 conversion result
 * @param {object} result the conversion result
 * @returns {string} the description text, or undefined when absent
 */
function getDescription(result) {
  const collection = getCollection(result);
  if (collection.$kind) {
    return collection.description;
  }
  return collection.info.description ? collection.info.description.content : undefined;
}

describe('Issue 1: Log.logWarning', function() {
  it('stores { code, message, ...details }', function() {
    const log = new Log();
    expect(log.warnings).to.deep.equal([]);
    log.logWarning('PORT_BINDING_NOT_FOUND', 'Port "P" references binding "tns:B".', { port: 'P', binding: 'tns:B' });
    expect(log.warnings).to.deep.equal([
      { code: 'PORT_BINDING_NOT_FOUND', message: 'Port "P" references binding "tns:B".', port: 'P', binding: 'tns:B' }
    ]);
  });

  it('defaults details to none', function() {
    const log = new Log();
    log.logWarning('NO_SERVICE', 'No service.');
    expect(log.warnings).to.deep.equal([{ code: 'NO_SERVICE', message: 'No service.' }]);
  });

  it('skips an entry JSON-identical to one already stored', function() {
    const log = new Log();
    log.logWarning('MESSAGE_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:In' });
    log.logWarning('MESSAGE_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:In' });
    expect(log.warnings).to.have.length(1);
  });

  it('keeps entries that differ in any detail', function() {
    const log = new Log();
    log.logWarning('MESSAGE_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:In' });
    log.logWarning('MESSAGE_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:Out' });
    log.logWarning('MESSAGE_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:In', operation: 'Echo' });
    log.logWarning('MESSAGE_NOT_FOUND', 'Other text.', { wsdlMessage: 'tns:In' });
    log.logWarning('PART_ELEMENT_NOT_FOUND', 'Missing message.', { wsdlMessage: 'tns:In' });
    expect(log.warnings).to.have.length(5);
  });

  it('keeps logError working', function() {
    const log = new Log();
    log.logError('error');
    expect(log.errors).to.equal('\nerror');
    expect(log.warnings).to.deep.equal([]);
  });
});

describe('Issue 1: result.warnings', function() {
  it('is an empty array for the clean repro in SOAP mode', async function() {
    const { result } = await convertWsdl(CLEAN);
    expect(result.result).to.equal(true);
    expect(Array.isArray(result.warnings) && result.warnings.length === 0).to.equal(true);
  });

  it('is an empty array for hello_world.wsdl in SOAP mode', async function() {
    const { result } = await convertCorpus('hello_world.wsdl');
    expect(result.result).to.equal(true);
    expect(Array.isArray(result.warnings) && result.warnings.length === 0).to.equal(true);
  });

  it('is an array for the dangling port binding repro in SOAP mode', async function() {
    const { result } = await convertWsdl(DANGLING_BINDING);
    expect(result.result).to.equal(true);
    expect(result.warnings).to.be.an('array');
  });

  it('is not part of the HTTP mode result', async function() {
    const { result } = await convertWsdl(DANGLING_BINDING, { requestType: 'HTTP' });
    expect(result.result).to.equal(true);
    expect(result).to.not.have.property('warnings');
  });
});

describe('Issue 1: diagnostics never go into the collection description', function() {
  ['SOAP', 'HTTP'].forEach((requestType) => {
    it(`leaves the description of the dangling port binding repro free of diagnostics (${requestType})`,
      async function() {
        const { result } = await convertWsdl(DANGLING_BINDING, { requestType }),
          description = getDescription(result) || '';
        expect(result.result).to.equal(true);
        DIAGNOSTIC_TEXTS.forEach((text) => {
          expect(description).to.not.include(text);
        });
        expect(description).to.not.include('\n');
      });

    it(`keeps exactly the WSDL documentation as the description (${requestType})`, async function() {
      const { result } = await convertWsdl(DOCUMENTED, { requestType });
      expect(getDescription(result)).to.equal('Echoes the text back');
    });
  });

  it('omits the v3 description when the WSDL has no documentation', async function() {
    const { result } = await convertWsdl(DANGLING_BINDING);
    expect(getCollection(result)).to.not.have.property('description');
  });

  it('gives an empty v2.1 description when the WSDL has no documentation', async function() {
    const { result } = await convertWsdl(DANGLING_BINDING, { requestType: 'HTTP' });
    expect(getCollection(result).info.description.content).to.equal('');
  });
});
