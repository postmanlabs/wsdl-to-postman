# wsdl-to-postman

Enables Postman support of the WSDL specification
browserify index.js --standalone xsd2jsonschemafaker > xsd2jsonschemafaker.js

### Options:

Check out complete list of options and their usage at [OPTIONS.md](/OPTIONS.md)

## SOAP requests (v3 collections)

With `requestType: 'SOAP'` the converter generates a Postman v3 collection instead of a v2.1 one. SOAP 1.1 and 1.2 operations become `soap-request` items, and operations bound to plain HTTP become `http-request` items.

```javascript
const { convert } = require('@postman/wsdl-to-postman');

convert({ type: 'string', data: wsdl }, { requestType: 'SOAP' }, (err, result) => {
  // result.output[0] is { type: 'collection', collectionVersion: 'v3', data: { collection } }
});
```

- The SOAP version goes in `settings.soapVersion` and the SOAP action in `action`. No `Content-Type` or `SOAPAction` header is written, because the runtime derives both.
- `mime:multipartRelated` input parts become `body.attachments` rows with `settings.attachmentMode: 'swa'`, and only the SOAP body part goes in the envelope. A binding, port or endpoint that references a `wsoma:OptimizedMimeSerialization` policy gets `settings.attachmentMode: 'mtom'` on that port's requests.
- Every port (WSDL 2.0: endpoint) of a binding gets a folder (`folderStrategy: 'Port/Endpoint'`) and a `{{<port>BaseUrl}}` variable, with a copy of the binding's requests; a port name used by several services is qualified as `<service>.<port>`. SOAP endpoints that are not SOAP over HTTP are skipped (see `NON_HTTP_TRANSPORT_SKIPPED` and `NON_HTTP_ADDRESS_SKIPPED`).
- A `sp:UsernameToken` policy becomes `ws-security` auth with empty credentials, instead of a `wsse:Security` header in the envelope. SAML and transport binding headers stay in the envelope.
- Each output becomes a `soap-example` with status 200, and each fault becomes one with status 500 and a `soap:Fault` envelope.
- Each `soap:headerfault` element (once, however many headers declare it) becomes a `soap-example` named `<operation> header fault - <element>`, after the fault examples, with status 500, the header fault element in `soap:Header` and a `soap:Fault` without `detail` in `soap:Body`.
- Sample values are the same on every run, so regenerating from an unchanged definition gives the same collection.

### Conversion warnings

A successful SOAP-mode conversion also returns `result.warnings`, the problems the converter tolerated while generating the collection. It is always an array, and `[]` for a clean definition. Each entry is `{ code, message, ...component names }`: a stable code, a readable message, and the names of the WSDL components involved. Identical entries are reported once. Warnings are never written into a collection, folder or request description, which holds only the definition's own documentation. The v2.1 (`requestType: 'HTTP'`) result has no `warnings` field.

The converter can emit these codes:

| Code | Meaning |
| --- | --- |
| `PORTTYPE_NOT_FOUND` | A WSDL 1.1 binding references a portType that is not defined, so its requests are generated from the binding and port with an empty Body and no examples. The entry names the `binding` and the `portType` as written, and the message names the `wsdl:import` it was expected from when one with a `location` has the namespace of its prefix and was not loaded. |
| `PORTTYPE_OPERATION_NOT_FOUND` | A WSDL 1.1 binding operation has no operation of the same name in its portType, so its request has an empty Body and no examples. The entry names the `binding`, the `portType` and the `operation`. |
| `QNAME_NAMESPACE_MISMATCH` | A WSDL 1.1 binding `type`, or the `message` of a portType operation input, output or fault, `soap:header` or `soap:headerfault`, has a prefix bound to a namespace that defines no portType or message of that local name, so the one of that name in another namespace is used. The entry names the `binding` and the `portType` as written, or the `portType` (or, for a header, the `binding`), the `operation` and the `wsdlMessage` as written (a header is named by its tag as written, e.g. `soap12:header of the input`), and the message names the `wsdl:import` the component was expected from when one with a `location` has that namespace and was not loaded. An unprefixed reference takes the default namespace in scope (Namespaces in XML 1.0, section 6.2), so `type="EchoPortType"` under `xmlns="http://schemas.xmlsoap.org/wsdl/"` is reported too; a reference whose prefix is not declared resolves by local name without a warning. The same holds for a WSDL 2.0 binding `interface` (or, for a binding without one, the `interface` of the service that applies it), an interface `extends` entry and a binding operation `ref`; these entries name the `binding` and the `interface` as written (with the `service`), the `interface` and the `extends` entry as written, or the `binding`, its `interface` and the `operation` as written. So does a WSDL 2.0 `outfault` `ref`, whose entry names the `interface` and the `operation` that declare it and the `fault` as written. |
| `INTERFACE_NOT_FOUND` | A WSDL 2.0 binding `interface` (or, for a binding without one, the `interface` of the service whose endpoint applies it) names no interface, so only the operations the binding lists get requests, each with the placeholder named after its `ref` as its Body (no body for an HTTP GET binding) and no examples; or an interface `extends` entry names no interface, so nothing is inherited from it; or a binding has no `interface` and no endpoint of a service with an `interface` applies it, so no requests are created for it. The entry names the `binding` and the `interface` as written (and the `service`), the `interface` and the `extends` entry as written, or the `binding` (and the `service` that applies it). |
| `INTERFACE_OPERATION_NOT_FOUND` | A WSDL 2.0 binding operation `ref` names no operation of the binding's interface or of an interface it extends. The request is still generated with its name, URL and SOAPAction; its Body holds the placeholder named after the reference, e.g. `<tns:noSuchOperation xmlns:tns="urn:acme">The element or type could not be found tns:noSuchOperation</tns:noSuchOperation>` (an HTTP GET request has no body), and it has no examples. The entry names the `binding`, its `interface` and the `operation` as written. |
| `INTERFACE_FAULT_NOT_FOUND` | A WSDL 2.0 interface operation of a SOAP binding has an `outfault` whose `ref` names no fault of its interface or of an interface it extends. The fault example is still generated, named after the reference, e.g. `greet fault - noSuchFault`, with the placeholder named after it in its detail, e.g. `<tns:noSuchFault xmlns:tns="urn:acme">The element or type could not be found tns:noSuchFault</tns:noSuchFault>`. The entry names the `binding`, the `interface` and the `operation` that declare the outfault, and the `fault` as written. |
| `SERVICE_INITIATED_OPERATION_SKIPPED` | A WSDL 2.0 interface operation, listed by the binding or bound by the default binding rules, has a pattern that starts with a message from the service (`out-only`, `robust-out-only`, `out-in` or `out-optional-in`), so no request is created for it. The entry names the `binding`, the `interface` that declares the operation, the `operation` and the `pattern`. |
| `DUPLICATE_BINDING_OPERATION` | A WSDL 2.0 binding lists the same interface operation more than once (WSDL 2.0 Part 1 section 2.9.1), so only the first one gets a request. The entry names the `binding`, its `interface` and the `operation` as written. |
| `INTERFACE_WITHOUT_OPERATIONS` | The interface of a WSDL 2.0 binding that lists no operations has no operations, declared or inherited, so the binding has no requests. The entry names the `binding` and the `interface`. |
| `UNKNOWN_SOAP_VERSION` | A WSDL 2.0 SOAP binding has a `wsoap:version` other than `1.1` or `1.2`, e.g. `2.0`, so it is converted as SOAP 1.2, the default (WSDL 2.0 Part 2 section 5.4.4): a SOAP 1.2 envelope, `settings.soapVersion: '1.2'` and SOAP 1.2 faults. The entry names the `binding` and the `version` as written. |
| `MESSAGE_NOT_FOUND` | A WSDL 1.1 portType operation input, output or fault, `soap:header` or `soap:headerfault` references a message that is not defined, or has no `message` attribute. For a message that is not defined the request or example is still generated: its Body, Header or fault `detail` holds a placeholder named after the message, and a fault example is named after it, e.g. `Echo fault - FaultX`; without a `message` attribute nothing is written for the reference. The entry names the `portType` (or, for a header, the `binding`), the `operation` and the `wsdlMessage` as written, and the message lists the defined messages and names the `wsdl:import` the message was expected from when one with a `location` has the namespace of its prefix and was not loaded. |
| `PART_ELEMENT_NOT_FOUND` | A WSDL 1.1 message part `element=` does not resolve, so the generated XML holds a placeholder in that element's name and namespace, in the part's place. For a message with several parts or a `type=` part the entry names the `wsdlMessage` and the `part`; for a message whose only part is an element it names the `operation` (and, for a `soap:header` or `soap:headerfault`, the `binding`) and the `wsdlMessage` as written. When the element is declared in `wsdl:types` but was left out by the schema conversion, the message says so and names the `XSD_*` warning that tells why, e.g. `(see XSD_COMPONENT_SKIPPED)`, instead of saying it is not defined. A part is reported once an operation writes it: a Body part the binding selects (not one left out by `soap:body parts=` or sent as a MIME attachment), a header or header fault part, or a fault part. On an HTTP binding the part is left out of URL and form parameters, and the message says so. |
| `PART_TYPE_NOT_FOUND` | A WSDL 1.1 message part `type=` does not resolve (XSD built-ins always resolve), so the generated XML holds a placeholder accessor named after the part in the part's place, e.g. `<b>The element or type could not be found tns:Missing</b>`, instead of dropping the part. The entry names the `wsdlMessage` and the `part`, and the message tells a type that is not declared from one the schema conversion left out, as for `PART_ELEMENT_NOT_FOUND`. |
| `PART_NOT_FOUND` | A WSDL 1.1 `soap:header` or `soap:headerfault` names a `part` its message does not have, so the header block is a placeholder named after the part; or it names no part of a message without parts, so no header block (or header fault example) is written for it. The entry names the `binding`, the `operation`, the `wsdlMessage` and, when the header names one, the `part` as written. |
| `XSD_COMPONENT_SKIPPED` | A top-level schema component (`component`, e.g. `complexType ArrayOfString`) could not be converted and was left out; everything else in `wsdl:types` is still converted. The entry also names the `schemaIndex` and the schema's `targetNamespace`. |
| `XSD_SCHEMA_SKIPPED` | A whole schema (`schemaIndex`) could not be converted and was left out; the other schemas are still converted. |
| `XSD_UNRESOLVED_REFERENCE` | A type or element reference (`type`, in `namespace`) could not be resolved; only the elements that use it are affected. |
| `XSD_CONVERSION_FAILED` | The schemas of `wsdl:types` could not be converted, even with the failing parts left out. |
| `PORT_BINDING_NOT_FOUND` | A WSDL 1.1 port references a binding that is not defined, or has no `binding` attribute, so no requests are created for that port. The entry names the `service`, the `port` and the `binding` as written, and the message lists the defined bindings. |
| `BINDING_WITHOUT_PORT` | A binding is not referenced by any WSDL 1.1 port or WSDL 2.0 endpoint, so its endpoint address is unknown. A SOAP binding's requests use the URL `{{<binding>BaseUrl}}` (`{{<binding>BaseUrl2}}` when a port's variable already has that name) and the collection gets that variable with an empty value, to fill in, which `syncV3Collection` does not overwrite; an HTTP binding's requests have no URL. The entry names the `binding`. |
| `NON_HTTP_TRANSPORT_SKIPPED` | A SOAP binding's transport (WSDL 1.1 `soap:binding` or `soap12:binding` `transport`, WSDL 2.0 `wsoap:protocol`) is not HTTP, e.g. `http://www.w3.org/2010/soapjms/` or `http://schemas.microsoft.com/soap/tcp`, so it gets no requests. `http://schemas.xmlsoap.org/soap/http`, `http://schemas.xmlsoap.org/soap/https`, `http://www.w3.org/2003/05/soap/bindings/HTTP/` and `http://www.w3.org/2006/01/soap11/bindings/HTTP/` (any case, with or without a trailing slash) and a missing transport are HTTP. The entry names the `binding` and the `transport`. |
| `NON_HTTP_ADDRESS_SKIPPED` | A port (WSDL 2.0: endpoint) of a SOAP binding has an address with a URI scheme other than `http` or `https`, e.g. `jms:queue:person.queue`, `net.tcp://...` or `mailto:...`, so that port gets no requests; an address without a scheme, such as `REPLACE_WITH_ACTUAL_URL` or a relative path, is kept. A binding whose ports are all skipped gets no requests. The entry names the `service`, the `port` and the `address`. |
| `NO_SERVICE` | The definition has no `wsdl:service`, so no endpoint address is known; its SOAP requests use the URL `{{<binding>BaseUrl}}` of their binding, whose variable has an empty value. A folder input whose WSDLs define no service is converted from the one WSDL that no other one imports. |
| `NO_BINDINGS` | The definition has no `wsdl:binding`, so the collection has no requests. |
| `ELEMENT_NOT_FOUND` | An element or attribute inside a message could not be resolved from the schema (its type, or the element or attribute it references, is not defined), so the generated XML holds a placeholder for it. The entry names the `operation`, `binding`, `part` (`input`, `output`, `fault`, `header` or `headerfault`) and the local `element` or `attribute` name. A message or message part that is itself missing, in the Body, a header or a header fault, is reported as `MESSAGE_NOT_FOUND`, `PART_NOT_FOUND`, `PART_ELEMENT_NOT_FOUND` or `PART_TYPE_NOT_FOUND` instead. A WSDL 2.0 `wsoap:header` whose `element` is not declared is reported here with `part: 'header'`, and a WSDL 2.0 interface fault, referenced by an `outfault` of a SOAP binding's operation, whose `element` is not declared with `part: 'fault'`: its fault example's detail holds the placeholder, e.g. `<tns:greetError xmlns:tns="urn:acme">The element or type could not be found tns:greetError</tns:greetError>`. |

A placeholder keeps the name and namespace of the element or attribute it stands for, and its text is `The element or type could not be found <QName>`, naming the missing reference as written in the definition: `<tns:colour>The element or type could not be found tns:Colour</tns:colour>` for a child whose type is missing, `<tns:NotDeclared xmlns:tns="urn:ex">The element or type could not be found tns:NotDeclared</tns:NotDeclared>` for a message part whose element is missing.

`syncV3Collection(latest, existing, options)` merges a freshly generated collection into one the user already has, and returns `{ collection }` for the caller to diff. Both collection arguments are `{ collection }` definitions and neither is changed. It follows the spec-to-collection sync of the other specification types.

- Ids are kept on every matched node, and new nodes have no id.
- Collection variables are upserted by key, except that a secret value, and a value the user gave a variable the definition leaves empty (the base URL of a binding without a port), is kept.
- Folders are matched by name; a `<service>.<port>` folder also matches the `<port>` folder generated before its port name was used by a second service, and, in a collection without folders, a new port folder takes the root requests (the requests of a binding with a single port) that pair with its own and whose URL names its port, or, paired by name, the first new folder takes them; other root requests stay.
- Requests are matched by name within the same SOAP version. A request whose name changed on either side is matched by its SOAP action.
- The definition owns the request name, description, `url`, `action`, the shape of `body.content`, `settings.soapVersion`, a declared `settings.attachmentMode`, and which examples exist.
- The user keeps headers, scripts, auth, schema, other settings and attachment files.
- Examples are paired by status code in order. Examples with a status code the definition no longer has are removed, and extra examples with a status code it still has are kept.

| Option | Default | When `true` | When `false` |
| --- | --- | --- | --- |
| `syncExamples` | `false` | Sample values from the definition replace the user's values in envelopes, bodies, headers and examples. | The user's values are kept wherever the element or key still exists. |
| `deleteOrphanedRequests` | `false` | Requests and folders the definition no longer has are removed. | They are kept. |

## Command Line Interface

The converter can be used as a CLI tool as well. The following [command line options](#options) are available.

`wsdl2postman [options]`

### Options
- `-v`, `--version`  
  Specifies the version of the converter

- `-s <source>`, `--spec <source>`  
  Used to specify the WSDL specification (file path) which is to be converted

- `-o <destination>`, `--output <destination>`  
  Used to specify the destination file in which the collection is to be written

- `-t`, `--test`  
  Used to test the collection with an in-built sample specification

- `-p`, `--pretty`  
  Used to pretty print the collection object while writing to a file

- `-O`, `--options`
  Used to supply options to the converter, for complete options details see [here](/OPTIONS.md)

- `-c`, `--options-config`  
  Used to supply options to the converter through config file, for complete options details see [here](/OPTIONS.md)

- `-h`, `--help`  
  Specifies all the options along with a few usage examples on the terminal


### Usage

**Sample usage examples of the converter CLI**


- Takes a specification (spec.wsdl) as an input and writes to a file (collection.json) with pretty printing and using provided options
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p -O folderStrategy=Service
```

- Takes a specification (spec.wsdl) as an input and writes a v3 collection of SOAP requests to a file (collection.json)
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p -O requestType=SOAP
```

- Takes a specification (spec.wsdl) as an input and writes to a file (collection.json) with pretty printing and using provided options via config file
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p  -c ./examples/cli-options-config.json
```

- Testing the converter
```terminal
$ wsdl2postman --test
```


## Conversion Schema data example values


| *WSDL Type* | *default value* | *note* |
| --- | --- | :---: |
| integer, int, number, decimal, double, float, long, short, unsignedInt, unsignedLong, unsignedShort  | random between 2 and 100 | if there are defined min and max use them and generates random value between those boundaries |
| string |   the word "string" | if there is a pattern a random string that conforms to that pattern, if there is minimum or maximum a string that conforms to that length e.g. the word "string....." for minimum (11) or "str.." for maximum (5)  |
| date | today's date | in xsd dateTime format according to: https://www.w3.org/TR/xmlschema11-2/#date |

An element, sequence, choice or group ref with `maxOccurs` above 1 is written max(2, `minOccurs`) times (copies of a choice cycle through its branches), and nested repeats multiply. No element is written more than 64 times in all: a particle writes at most 64 copies, and fewer inside a repeated parent (64 divided by the number of copies of the parent, at least 1), so a huge `minOccurs` or deeply nested repeats cannot exhaust memory.

- DateTime XSD format
```terminal
-?([1-9][0-9]{3,}||0[0-9]{3})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(Z|(\\+|-)((0[0-9]|1[0-3]):[0-5][0-9]|14:00))?
```
