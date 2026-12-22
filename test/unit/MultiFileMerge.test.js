const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  {
    SchemaPack
  } = require('../../lib/SchemaPack'),
  MULTI_FILE = path.join(__dirname, '../data/multiFile'),
  FOLDERS = [
    'wsdl-test-1-single-file',
    'wsdl-test-2-xsd-refs-only',
    'wsdl-test-3-xsd-import-only',
    'wsdl-multi-file',
    'wsdl-test-4-xsd-redefine',
    'wsdl-test-5-wsdl20-single-file',
    'wsdl-test-6-wsdl20-include',
    'wsdl-test-7-xml-schema-file',
    'wsdl-test-8-wsdl-as-xml'
  ];

/**
 * Lists the WSDL and schema files of a fixture folder
 * @param {string} folder the folder name under test/data/multiFile
 * @param {boolean} relative whether to name files as the backend does, by their path from the spec root
 * @returns {Array} the converter folder input
 */
function readFolder(folder, relative = false) {
  const root = path.join(MULTI_FILE, folder),
    walk = (directory) => {
      return fs.readdirSync(directory).reduce((files, name) => {
        const filePath = path.join(directory, name);
        return files.concat(fs.statSync(filePath).isDirectory() ? walk(filePath) : [filePath]);
      }, []);
    };
  return walk(root).map((filePath) => {
    return {
      fileName: relative ? path.posix.resolve('/', path.relative(root, filePath).split(path.sep).join('/')) : filePath,
      content: fs.readFileSync(filePath, 'utf8')
    };
  });
}

/**
 * Merges and converts a fixture folder the way the app's folder import does
 * @param {string} folder the folder name under test/data/multiFile
 * @param {object} options conversion options
 * @param {boolean} relative whether to name files by their path from the spec root
 * @returns {Promise<object>} the conversion result
 */
function convertFolder(folder, options = {}, relative = false) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data: readFolder(folder, relative) }, options);
    schemaPack.mergeAndValidate((mergeError, status) => {
      if (mergeError || !status.result) {
        return reject(mergeError || new Error(status.reason));
      }
      schemaPack.convert((error, result) => {
        return error ? reject(error) : resolve(result);
      });
    });
  });
}

/**
 * Returns the CreateOrder envelope of a SOAP mode conversion
 * @param {object} result the conversion result
 * @returns {string} the envelope
 */
function getCreateOrderEnvelope(result) {
  const find = (items) => {
    for (const item of items) {
      if (item.$kind === 'collection') {
        const found = find(item.items);
        if (found) {
          return found;
        }
      }
      else if (item.name === 'CreateOrder') {
        return item;
      }
    }
  };
  return find(result.output[0].data.collection.items).body.content;
}

describe('Multi-file WSDL merge', function () {

  FOLDERS.forEach((folder) => {
    it(`Should give CreateOrder a full body from the folder ${folder}`, function () {
      return Promise.all([convertFolder(folder), convertFolder(folder, { requestType: 'SOAP' })])
        .then(([httpResult, soapResult]) => {
          const envelope = getCreateOrderEnvelope(soapResult);
          expect(httpResult.output).to.have.length(1);
          expect(JSON.stringify(httpResult)).to.not.include('could not be found');
          expect(envelope).to.not.include('could not be found');
          expect(envelope).to.match(/<\w+:street>/);
        });
    });
  });

  it('Should resolve files named by their path from the spec root, as the backend sends them', function () {
    return convertFolder('wsdl-multi-file', { requestType: 'SOAP' }, true).then((result) => {
      expect(getCreateOrderEnvelope(result)).to.include('<cmn:street>');
    });
  });

  it('Should accept a folder with one WSDL that references nothing', function () {
    return convertFolder('wsdl-test-1-single-file').then((result) => {
      expect(result.result).to.equal(true);
    });
  });

  it('Should keep the including schema of an xsd:include', function () {
    return convertFolder('wsdl-test-2-xsd-refs-only', { requestType: 'SOAP' }).then((result) => {
      const envelope = getCreateOrderEnvelope(result);
      expect(envelope).to.include('<ord:CreateOrderRequest');
      expect(envelope).to.include('<ord:lineItem>');
    });
  });

  it('Should apply an xsd:redefine to the type it redefines', function () {
    return convertFolder('wsdl-test-4-xsd-redefine', { requestType: 'SOAP' }).then((result) => {
      const envelope = getCreateOrderEnvelope(result);
      expect(envelope).to.include('<ord:street>');
      expect(envelope).to.include('<ord:city>');
      expect(envelope).to.include('<ord:country>');
    });
  });

  it('Should merge the messages and port types of a wsdl:import into the root', function () {
    return convertFolder('wsdl-multi-file').then((result) => {
      const names = result.output[0].data.item.reduce((all, folder) => {
        return all.concat(folder.item.map((request) => { return request.name; }));
      }, []);
      expect(names).to.include.members(['CreateOrder', 'GetOrder', 'CancelOrder', 'GetCustomer']);
    });
  });

  it('Should merge a WSDL 2.0 include', function () {
    return convertFolder('wsdl-test-6-wsdl20-include', { requestType: 'SOAP' }).then((result) => {
      expect(getCreateOrderEnvelope(result)).to.include('<tns:street>');
    });
  });

  it('Should give fields of a type from another schema the prefix of that schema, and declare it', function () {
    return convertFolder('wsdl-test-3-xsd-import-only', { requestType: 'SOAP' }).then((result) => {
      const envelope = getCreateOrderEnvelope(result);
      expect(envelope).to.include('xmlns:cmn="http://example.com/common/schema"');
      expect(envelope).to.match(/<ord:shippingAddress>\s*<cmn:street>/);
      expect(envelope).to.match(/<ord:unitPrice>\s*<cmn:amount>/);
      expect(envelope).to.include('<ord:customerId>');
    });
  });
});
