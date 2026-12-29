# WSDL to Postman Changelog

## [Unreleased]

### Added

-   `requestType: 'SOAP'` option that generates a v3 collection of `soap-request` items, with SwA and MTOM attachments, WS-Security auth and fault examples.
-   `syncV3Collection(latest, existing, { syncExamples, deleteOrphanedRequests })` to merge a regenerated v3 collection into an existing one.
-   `result.warnings` on SOAP-mode conversions: structured, de-duplicated `{ code, message, ... }` entries, `[]` for a clean definition.

### Fixed

-   Multi-file WSDLs: imports and includes are found by their location before their namespace, so a schema pulled in with `xsd:include` is no longer dropped.
-   Multi-file WSDLs: `xsd:redefine`, `wsdl:import` and WSDL 2.0 `include` are merged instead of failing or losing types.
-   A folder holding one WSDL that references no other file is converted instead of failing with "doesn't contain any root file".
-   Multi-file WSDLs given with Windows paths find their imports and includes by location.
-   Fields of a type from another schema get that schema's prefix, and every prefix used in a request body is declared.
-   An element, attribute or message part that cannot be resolved keeps its own name and namespace, and its placeholder text names the missing reference as written, e.g. `<tns:colour>The element or type could not be found tns:Colour</tns:colour>`, instead of an unqualified `<error>` element. SOAP-mode conversions report each one as an `ELEMENT_NOT_FOUND` warning, except a message, or a message part, that is itself missing, which is reported as `MESSAGE_NOT_FOUND`, `PART_NOT_FOUND`, `PART_ELEMENT_NOT_FOUND` or `PART_TYPE_NOT_FOUND` (see below).
-   Attribute references to a global attribute declared in any schema of `wsdl:types` resolve, not only those declared in the first schema.
-   A schema component that cannot be converted, or a reference that cannot be resolved, no longer loses every element and type of `wsdl:types`. Only that component is left out, only the elements that use it get a placeholder, and SOAP-mode conversions report it as an `XSD_*` warning instead of writing to the console.
-   A sequence or choice with `maxOccurs` above 1 no longer replaces every body with an error placeholder, and a repeated element of a built-in or anonymous type is no longer dropped. Any element, sequence, choice or group ref with `maxOccurs` above 1 is written max(2, `minOccurs`) times, copies of a choice cycling through its branches, and no element more than 64 times.
-   An `xsd:any` wildcard inside a choice no longer replaces the body of the element that uses it with a placeholder and an `XSD_COMPONENT_SKIPPED` warning. Nothing is written for the wildcard, or for a branch that holds only wildcards: the choice shows one of its other branches, repeated copies cycle through those branches only, and a choice with no other branch adds nothing.
-   An inline (anonymous) complex type nested inside another one keeps its content, e.g. `<tns:customer><tns:address><tns:city>string</tns:city></tns:address></tns:customer>` instead of an empty `<tns:address/>`. Recursion through named types is still cut.
-   An `<xsd:element ref>` to a global element of a built-in type, e.g. `<xsd:element name="Comment" type="xsd:string"/>`, is written with its sample value (`<tns:Comment>string</tns:Comment>`) instead of being dropped, and a forward reference to one no longer replaces the element with a placeholder and an `XSD_UNRESOLVED_REFERENCE` warning. A ref to a global element of an anonymous simple type gets its value instead of an empty element. A ref to a global element of another schema is written in that element's namespace, as are its qualified fields, with its type's sample value instead of `default value`, without a double prefix such as `<tns:a:Item>`, and with its prefix declared on the message root, including a prefix declared only on the `<xsd:element ref>` node. A message root written with a default namespace also declares its own prefix when its fields or attributes use it, e.g. Workday's `wd:version`.
-   An element of type `xsd:negativeInteger` no longer replaces the body of its message with a placeholder and an `XSD_COMPONENT_SKIPPED` warning. A numeric element whose maximum is below 2, such as `xsd:negativeInteger`, `xsd:nonPositiveInteger` or a restriction with `maxInclusive` -5, gets a sample within its bounds instead of `2`; in SOAP mode the sample is the maximum, e.g. `-1`, `0` or `-5`.
-   Elements, types, groups and global attributes that share a local name across schemas of different namespaces resolve to the one of the namespace referenced, instead of the first one with that name. A WSDL 1.1 message part (`element=` or `type=`, also in `soap:header`) takes the element or type of its QName's namespace, with the prefix declared on the `wsdl:part`, `wsdl:message` or `wsdl:definitions`, e.g. `<b:Request><b:beta>100</b:beta></b:Request>` for `element="b:Request"` instead of urn:a's `<a:Request>`. A schema's reference to its own type, group or attribute, e.g. `type="tns:Money"`, uses that schema's definition, not an earlier schema's of the same name.
-   A QName prefix declared on a nested schema element (e.g. `<xsd:restriction base="soapenc:Array" xmlns:soapenc="...">`), or only on `wsdl:definitions` and used in `base=`, `ref=`, `itemType=`, `memberTypes=`, `substitutionGroup=` or `refer=`, no longer makes its schema component fail with an `XSD_COMPONENT_SKIPPED` warning. A prefix redeclared on a nested element, e.g. `<xsd:element name="customer" xmlns:tns="urn:shared" type="tns:Customer"/>`, applies only to that element instead of every later sibling. Unprefixed own-type references under a default WSDL namespace keep resolving to the target namespace.
-   In a schema whose default namespace is XML Schema (`<schema xmlns="http://www.w3.org/2001/XMLSchema">`), unprefixed built-in references such as `type="int"`, `base="decimal"` or `ref="schema"` resolve to the XML Schema built-ins instead of the target namespace. Their samples match the prefixed form (`<intElem>100</intElem>` instead of `2`, `<varInt>100</varInt>` instead of an empty `<varInt/>`), and a global element named like a built-in, e.g. `<element name="int" type="int"/>`, no longer refers to itself, which reported an `XSD_UNRESOLVED_REFERENCE` warning. Unprefixed references to the schema's own types keep resolving to the target namespace.
-   A SOAP-encoded array (a restriction of `soapenc:Array` with `wsdl:arrayType`) is written as two `<item>` members of its member type instead of an invalid `<@_soapenc:arrayType/>` element: `<item>string</item>` for `xsd:string[]`, an `<item>` holding the struct's fields for `tns:Pt[]`, members in one row for `xsd:string[,]`, and arrays of arrays (`xsd:string[][]`) as `<item>` arrays. Members are unqualified, and an unresolved member type gives them the placeholder and an `ELEMENT_NOT_FOUND` warning. An attribute is never written as an element. In a complex type used by a `type=` part, attributes and fields are written as through an `element=` part: an attribute of a simple type gets its sample, an unresolved one the placeholder with its prefix declared, and a field of a named type its own name, e.g. `<varStruct>` instead of `<SOAPStruct>`. A field or part of a SOAP encoding type named like an XSD built-in, e.g. `soapenc:string` or `soapenc:int` (`soapenc:base64` for `xsd:base64Binary`), samples like that built-in and keeps its type in `xsi:type`. In a SOAP envelope, a message part typed `xsd:int`, `xsd:long`, `xsd:short` or an unsigned one samples like a schema element of that type (`100` instead of `2`); HTTP-binding URLs and form bodies are unchanged.
-   Operations of style rpc, set on `soap:operation` or inherited from `soap:binding`, get a Body wrapper named after the operation (`<operation>Response` for the response), in the `soap:body` namespace or unqualified without one, e.g. `<rpc:Add xmlns:rpc="urn:calc:rpc"><a>100</a><b>100</b></rpc:Add>` instead of `<AddIn>`. It holds one unqualified accessor per part, named after the part (`<from>` instead of `<Point>`), whose fields keep their schema form; an `element=` part is the global element itself. Bodies with `use="encoded"` carry SOAP 1.1 section 5 type labels: `soap:encodingStyle` on the wrapper, `xsi:type` on every accessor and value, and `xsi:type="soapenc:Array"` with `soapenc:arrayType="xsd:string[2]"` on an array, in requests, response examples and fault details. Document/literal bodies are unchanged, and both output modes are affected. `validateTransaction` matches rpc requests and responses by their wrapper and checks the wrapper's namespace, the accessors against the message parts and the value of each accessor of a built-in type (an encoded nil or multi-reference accessor is read as SOAP 1.1 section 5 defines it), with the validation options meaning what they mean for document bodies, and it reports a body whose root names no message of the operation as a mismatch instead of failing.
-   Two operations whose messages use the same element no longer share one generated envelope when their headers differ: a `soap:header` or WS-Security header of one operation no longer leaks into another's request, or into a response example built from the same element, and the output no longer depends on operation order. WSDL 2.0 `wsoap:header` blocks are written in the request Header, with `soap:mustUnderstand="1"` when the binding sets `mustUnderstand`.
-   The SOAP Body of a WSDL 1.1 request or response example holds exactly the message parts the binding puts there, in both output modes: those `soap:body/@parts` names (also on a `soap:body` inside `mime:multipartRelated`), in that order, none for `parts=""`, a name the message lacks being ignored; without `parts`, every part except the `mime:content` attachment parts of that input or output and the parts the binding sends as a `soap:header` of the same message. Each part is written once. Document style no longer invents a wrapper named after the `wsdl:message` (`<PlaceOrderIn>`, `<DownloadDocumentOutput>`, `<ReplyBankingDataNotWrapped>`): the parts are written directly under Body, several as siblings in their own namespaces, and a `type=` part of a complex type as that type's fields (an empty Body for WCF's `MessageBody`). The response example of a `mime:multipartRelated` output no longer carries its attachment parts, and a `soap:header` with `part=` writes only that part's element in the Header, e.g. `<tns:Auth>` instead of the whole message, with a placeholder when the part cannot be resolved. Rpc wrappers hold only the selected parts. `validateTransaction` applies the same selection: the element children of a document style `soap:Body` must be exactly the selected parts, in that order, each once and with its name and namespace (none where no part is selected), and an element in `soap:Header` never stands for a body part. Each `element=` part is then validated against the schema of its namespace, also when its root is written with a prefix such as `<tns:GetOrder>`; the fields of a `type=` part of a complex type against that type, each field being one of the type's; and a `type=` part of an XSD built-in type against that built-in. A schema the validator cannot load still leaves the structure checked. An rpc wrapper must be named after the operation, hold accessors of the selected parts only, and be the only element of Body apart from the multi-reference values of an encoded body. An encoded rpc Body may also hold the multi-reference values the wrapper refers to through `href="#id"`, directly or through another such value, and nothing else; a reference to an `id` that no element of the Body has is a mismatch. Text directly under a document style Body, other than whitespace, is a mismatch. With `detailedBlobValidation` and `suggestAvailableFixes`, a mismatch in the shape of the Body (a wrong, missing, extra or misordered part, text, or an envelope that does not parse) carries `suggestedFix` `{ key: '//soap:Body', actualValue: <the envelope>, suggestedValue: <the generated envelope> }`, as the non-detailed mode already did, instead of the unwrapped payload. An empty Body no longer identifies an operation, and in detailed mode a schema error the validator has no pattern for no longer makes it throw. A `soap:header` written next to `soap:body` inside `mime:multipartRelated` is a header block too. Visible change for callers: SOAP-mode attachment rows are now named after WS-I Attachments Profile R2933, `body.attachments[].cid` being `<part>=<n>@postman` (e.g. `attachment=1@postman`, `n` the 1-based position of the attachment in the request) instead of the bare part name; `syncV3Collection` pairs an attachment row of an existing collection with the new row of the same part, so files, enabled state and descriptions picked under the old names are kept and the row takes the new cid.
-   A WSDL 1.1 message part typed with an XSD built-in outside the 14 that had samples (`dateTime`, `time`, `duration`, the `g*` types, `base64Binary`, `hexBinary`, `anyType`, `anySimpleType`, `anyURI`, `QName`, `token`, `byte`, `unsignedByte`, `nonNegativeInteger`, `positiveInteger`, `nonPositiveInteger`, `negativeInteger`, ...) is no longer dropped from rpc and multi-part bodies or from the query and form parameters of HTTP bindings, e.g. the Axis interop `echoDate` request holds `<inputDate xsi:type="xsd:dateTime">2000-01-01T00:00:00.000Z</inputDate>` instead of being an empty wrapper. Its sample is valid for its type and is the one an element of that type gets, except where that element's sample is invalid or empty: `P1D` for `duration`, `2000`, `2000-01`, `--01-01`, `---01` and `--01` for the `g*` types, and `636f6e74656e74` for `hexBinary`. A part's QName is resolved by its namespace. A `type=` QName names a built-in when it is an XSD 1.0 datatype name in XML Schema's namespace, in the 1999 or 2000/10 draft namespaces, or in SOAP encoding's (`soapenc:base64` for `base64Binary`), or when it is in no namespace (an undeclared prefix, or an unprefixed name without a default namespace) and no type or global element of the WSDL has its name; an unprefixed name such as `type="dateTime"` is read against the default namespace in scope. These parts all sample and validate alike, e.g. `x99:int` samples `100` as `xsd:int` does. A user type named like a built-in, e.g. `type="tns:date"` or `type="tns:int"`, or a global element so named in a multi-part message, e.g. `element="tns:dateTime"`, is used instead of the built-in (`<when>TODAY</when>` instead of `<when>2000-01-01Z</when>`), and an unprefixed `type="Foo"` part, or `element="Foo"` part of a multi-part message, resolves instead of being dropped. `validateTransaction` checks the values of these parts against their built-in in rpc and document bodies and in form bodies (`The request body needs to be of type xsd:duration, but we found "XP1DX"`), except for `NOTATION`, `ENTITY` and `ENTITIES`, whose values name declarations an envelope cannot carry, and it accepts the numeric and boolean values of generated v2.1 form bodies instead of throwing `Invalid syntax provided for requestList`.
-   WSDL 1.1 `soap:header` and `soap12:header` blocks follow the binding in both output modes. A header whose `part` its message lacks gets the placeholder, e.g. `<nosuch>The element or type could not be found nosuch</nosuch>`, also for a single-part message. Header blocks are namespace qualified: a `type=` part with `use="encoded"` is named after the part in the `soap:header` namespace and carries the SOAP encoding labels, e.g. envelope-styles LegacyQuote's `<rpc:trace xmlns:rpc="urn:acme:rpc" soap:encodingStyle="..." xsi:type="xsd:string">string</rpc:trace>` instead of `<trace>string</trace>`, and a literal `type=` part is qualified with its type's namespace. Headers of the `wsdl:output` are written in the response example, e.g. `<soap:Header><tns:Trace>...</tns:Trace></soap:Header>`, where before they appeared nowhere. Each `soap:headerfault` of the input or output headers gets a fault example named `<operation> header fault - <element>`, after the `wsdl:fault` examples, in document order and once per element written, however many headers or messages declare it: status 500, the header fault element in the Header (with the encoding labels and the `soap:headerfault` namespace for `use="encoded"`) and a Fault without detail, `soap:Client` with `<element> fault` for SOAP 1.1 or `soap12:Sender` in the SOAP 1.2 structure. A header fault whose message, part or element cannot be resolved gets the placeholder in the Header and, in SOAP mode, a `MESSAGE_NOT_FOUND`, `PART_NOT_FOUND` or `PART_ELEMENT_NOT_FOUND` warning (see below). Other examples are unchanged. Two header blocks written with the same name, e.g. encoded `session` accessors in two namespaces, are both written instead of the second replacing the first; blocks written identically, e.g. one header declared twice, are still written once. Output headers are part of the envelope cache key and header fault envelopes are not cached, so operations sharing a message keep their own headers whatever the operation order. `validateTransaction` accepts a header fault example: a response whose Body is a Fault and whose Header holds one of the operation's header fault elements must hold that element once, next to any other header blocks, and only a Fault without detail in its Body; the element is validated against its schema (`element=`), field by field against its type (`type=` of a complex type: each field one of the type's, with its name and namespace, labels included), or against its built-in. A Fault response whose Header holds no header fault element is still reported as no message of the operation.
-   A WSDL 1.1 SOAP input or output whose `wsdl:message` has no parts, e.g. ping, `echoVoid` or logout operations, gets an envelope in both output modes instead of no request body and a response example without a body: an empty `<soap:Body/>` for document style, and for rpc style an empty wrapper named after the operation (`<operation>Response` for the response) in the `soap:body` namespace, e.g. `<rpc:PingRpc xmlns:rpc="urn:ping"/>`, carrying `soap:encodingStyle` for `use="encoded"`. SOAP 1.1 and SOAP 1.2 alike; `soap:header` blocks, output headers and WS-Security headers are still written in the Header. One-way operations still get no response example, and an empty message on an HTTP binding still has no body. Operations sharing an empty message each keep their own envelope. `validateTransaction` accepts these requests and responses: a document style Body must then be empty, and an rpc wrapper must hold no accessor. An rpc request is matched by its wrapper, an empty Body by its SOAPAction; an empty Body sent without a SOAPAction stands for the first operation with the same endpoint path, in document order, that declares no SOAPAction and whose request Body holds no part, so it never matches an operation with Body parts.
-   Sample values are escaped for XML, so a request body, `soap:Header` block, response example, fault `<detail>` or header fault example built from an enumeration such as `R&amp;D` or `&lt;none&gt;`, or from a pattern sample containing `&` or `<`, is well-formed XML in both output modes: `<tns:dept>R&amp;D</tns:dept>`, `kind="R&amp;D"`, `<tns:tag>&lt;none&gt;</tns:tag>` instead of `R&D` and `<none>`, with `"` also escaped in attribute values, and a carriage return (and in attribute values a tab or line feed) written as a character reference so that it survives parsing. Rpc accessors, encoded bodies and simple-typed message roots are escaped alike; namespace URIs and placeholders are written as before. An element or attribute declared with `fixed="v"` or `default="v"` is sampled as `v`, instead of its enumeration, pattern or type sample, in every copy of a repeated element and in request bodies, response, fault and header examples, encoded bodies and HTTP-binding URL and form values, e.g. `<tns:pageSize>25</tns:pageSize>` for `default="25"` and `<tns:apiVersion>2.1</tns:apiVersion>` for `fixed="2.1"`; URL and form values are not XML and are not escaped, and `validateTransaction` suggests these values for missing or invalid form and query parameters. The value is read from the local declaration, from the global element or attribute a `ref=` names, or from the `ref=` site itself when it carries one, and from attributes inherited through `complexContent` and `simpleContent` derivations, an attribute taking the declaration of its name and namespace; it is decoded once and escaped like every other value (`fixed="R&amp;D"` gives `R&amp;D`). The value of an element of a complex type with simple or mixed content is not used, as the text of such elements is not written. `validateTransaction` compares namespaces that hold character references decoded, so a body in a namespace such as `urn:a&amp;b` matches its part instead of being reported in another namespace.
-   A WSDL 1.1 binding whose `type` names no defined portType, or a binding operation its portType does not define (e.g. a portType or portType operation renamed without updating the binding), is no longer silent. Its requests are still generated from the binding and port, with their name, URL and SOAPAction, an empty `<soap:Body/>` and no examples as before, and SOAP-mode conversions report a `PORTTYPE_NOT_FOUND` warning (`binding`, `portType` as written, the defined portTypes and, when a `wsdl:import` with a location has the namespace of its prefix and was not loaded, that import, e.g. `It is expected from wsdl:import location="imported/import1B.wsdl", which was not loaded.`) or a `PORTTYPE_OPERATION_NOT_FOUND` warning (`binding`, `portType`, `operation` and the portType's operations), once per binding or binding operation. Such an operation on an HTTP GET binding no longer fails the whole conversion with `Cannot read properties of undefined (reading 'children')`: its request keeps the URL without query parameters, and `validateTransaction` checks HTTP GET and form-encoded HTTP POST requests of such operations as operations without parameters instead of throwing. A binding `type` whose prefix ends in `tns` without being the target namespace prefix `tns`, e.g. `mytns:EchoPortType`, resolves its portType instead of giving empty bodies (the literal `tns:` was stripped wherever it occurred, giving `myEchoPortType`).
-   WSDL 1.1 references between components of a multi-file WSDL resolve in the namespace of their QName prefix, so a binding `type="b:PT"` uses the portType `PT` of the imported `urn:b` file, and a portType operation input, output or fault, `soap:header` or `soap:headerfault` with `message="b:M"` uses the message `M` of `urn:b`, instead of the same-named portType or message of another imported namespace (the body of a different service). A port `binding="b:B"` is likewise the port of the binding `B` of `urn:b`. Prefixes are read where the reference is written, e.g. on the binding or portType operation. A reference whose namespace defines no component of that local name still uses the one of another namespace, as before, and SOAP-mode conversions report it as a `QNAME_NAMESPACE_MISMATCH` warning, e.g. `Binding "EchoBinding" references portType "other:EchoPortType" in namespace "urn:other", but EchoPortType is only defined in "urn:echo". It was used anyway.`; an undeclared prefix still resolves by local name without a warning, while an unprefixed reference takes the default namespace in scope, so `type="EchoPortType"` under `xmlns="http://schemas.xmlsoap.org/wsdl/"` is reported as well. WSDLs with one target namespace convert as before.
-   A WSDL 1.1 portType operation input, output or fault, `soap:header` or `soap:headerfault` that references a `wsdl:message` that is not defined still gets its request or example, with the placeholder named after the missing message, e.g. `<tns:EchoInX xmlns:tns="urn:echo">The element or type could not be found tns:EchoInX</tns:EchoInX>` and the fault example `Echo fault - FaultX`, and SOAP-mode conversions now report it as a `MESSAGE_NOT_FOUND` warning (`portType` or `binding`, `operation`, `wsdlMessage` as written, the defined messages and, when a `wsdl:import` with a location has the namespace of its prefix and was not loaded, that import), e.g. `The input of operation "Echo" in portType "EchoPortType" references message "tns:EchoInX", which is not defined. Defined messages: EchoIn, EchoOut. The generated XML contains a placeholder.`, once per reference and without a second warning for its part. A portType input, output or fault, `soap:header` or `soap:headerfault` without a `message` attribute writes nothing, instead of a `could not be found undefined` placeholder or an `Echo fault - undefined` example, and is reported as `MESSAGE_NOT_FOUND` (`... has no message attribute, so its message is unknown and nothing is written for it.`). A `soap:header` or `soap:headerfault` whose `part` its message lacks reports `PART_NOT_FOUND`, and one that names no part of a message without parts no longer writes `<EMPTY_ELEMENT_BY_DEFAULT>default value</EMPTY_ELEMENT_BY_DEFAULT>` in the Header (or a header fault example): nothing is written for it, with a `PART_NOT_FOUND` warning. An unresolved header fault message or part is reported with these codes instead of `ELEMENT_NOT_FOUND`. `validateTransaction` accepts the placeholders it generates: a Body part, header block or header fault whose message, element or type does not resolve must be present with its name and namespace, as an rpc accessor must, but its content is not checked.
-   A WSDL 1.1 message part whose `element=` or `type=` does not resolve keeps its place in every message shape, in both output modes, instead of being dropped from messages with several parts or a `type=` part: an rpc or `type=` part becomes an accessor named after the part, e.g. `<b>The element or type could not be found tns:Missing</b>` or axis1 `echoMap`'s `<input>The element or type could not be found xml-soap:Map</input>` instead of an empty wrapper, and an element part its element's placeholder, in the Body or Header. SOAP-mode conversions report each such part once an operation writes it (the Body parts the binding selects, so not a part left out by `soap:body parts=` or sent as a MIME attachment, a `soap:header` part, or a fault part), as `PART_TYPE_NOT_FOUND` or `PART_ELEMENT_NOT_FOUND` (`wsdlMessage`, `part`), e.g. `Part "b" of message "EchoIn" references type "tns:Missing", which is not defined in the schema. The generated XML contains a placeholder.`, and a message whose only part is a missing element, in the Body, a `soap:header` or a `soap:headerfault`, as `PART_ELEMENT_NOT_FOUND` (`operation`, `wsdlMessage`, and `binding` for a header), e.g. `The input message "tns:EchoIn" of operation "Echo" has a part whose schema element "EchoRequestX" is not defined. The generated XML contains a placeholder.`, instead of `ELEMENT_NOT_FOUND` for a header fault. A part whose element or type is declared in `wsdl:types` but was left out by the schema conversion says `which is declared in wsdl:types but could not be converted (see XSD_COMPONENT_SKIPPED)` instead. A WSDL 2.0 `wsoap:header` whose element is not declared reports `ELEMENT_NOT_FOUND` with `part: 'header'`. HTTP-binding URL query and form parameters leave such a part out, as before, and its warning says so (`It is left out of URL and form parameters, and XML contains a placeholder.`). A literal `type=` header block placeholder is qualified with its type's namespace, as a resolved one is.
-   A WSDL 1.1 port whose `binding` names no defined binding is reported in SOAP-mode conversions as a `PORT_BINDING_NOT_FOUND` warning (`service`, `port`, `binding` as written and the defined bindings) instead of disappearing silently, e.g. headers-and-bindings `BrokenPort`. A port without a `binding` attribute is reported as `Port "P0" of service "S" has no binding attribute.` A SOAP binding that no port references, valid WSDL or the binding the broken port meant, gets requests with the URL `{{<binding>BaseUrl}}` and a collection variable of that name with an empty value, to fill in, in both output modes, instead of requests without a URL, e.g. `{{CalculatorSoap12BaseUrl}}` (`{{<binding>BaseUrl2}}` when a port's variable already has that name), and SOAP-mode conversions report a `BINDING_WITHOUT_PORT` warning naming the binding and the variable. The same applies to a WSDL 2.0 SOAP binding that no endpoint references. HTTP bindings without a port keep requests without a URL and are reported as `BINDING_WITHOUT_PORT` too (`Its requests have no URL.`). `syncV3Collection` keeps the value a user gave such a variable, as the definition's value is empty.
-   A folder holding a single WSDL without `wsdl:service`, such as an abstract interface contract, is converted instead of failing with "Provided multi-file WSDL definition doesn't contain any root file.", and so is a folder whose WSDLs define no service when exactly one of them is imported by no other. Their SOAP requests use the URL `{{<binding>BaseUrl}}`, with a collection variable of that name and an empty value, and SOAP-mode conversions report a `NO_SERVICE` warning. A definition without any `wsdl:binding`, e.g. one holding only types and messages, converts to a collection without requests and SOAP-mode conversions report a `NO_BINDINGS` warning. When no root can be chosen the error explains the rule: `Provided multi-file WSDL definition doesn't contain any root file. The root file is the WSDL that defines a wsdl:service; when no file defines one, provide only the WSDL whose bindings should become requests.`, and when several WSDLs define a service and none imports the others: `Provided multi-file WSDL definition doesn't contain any root file. Several WSDLs define a wsdl:service and none of them imports the others; provide the root WSDL, which imports the others, with the files it imports.`
-   A WSDL 2.0 binding binds every operation of its interface, as the default binding rules say, instead of only the operations it lists: a binding with no `<operation>` children no longer gives an empty collection, and one that lists some operations no longer drops the others, in both output modes. The listed operations come first, in binding order, with their own `wsoap:action` and `wsoap:header`; then each other operation, in interface order (own operations first, then inherited ones breadth-first), with its body, response and fault examples and the binding's SOAP version, and no SOAPAction. A binding without `interface` uses the `interface` of the service whose endpoint applies it. A defaulted operation's request is named after the interface operation; a listed one keeps its name. An operation a client cannot start (`out-only`, `robust-out-only`, `out-in`, `out-optional-in`) gets no request, and SOAP-mode conversions report it as `SERVICE_INITIATED_OPERATION_SKIPPED`. A message whose `element` is `#none` gets an empty `<soap:Body/>`, like a WSDL 1.1 message without parts, and so do `#any` and `#other`, whose content cannot be sampled, instead of `<error>The element or type could not be found #none</error>`. An operation listed twice gets one request (`DUPLICATE_BINDING_OPERATION`), an interface without operations is reported as `INTERFACE_WITHOUT_OPERATIONS`, and a binding without `interface` that no endpoint of a service with an `interface` applies no longer fails the conversion: it gets no requests and an `INTERFACE_NOT_FOUND` warning. `validateTransaction` matches a request for an operation without a SOAPAction (also a WSDL 1.1 `soapAction=""`) by its prefixed Body root, e.g. `<tns:greet>`, on the operation's own endpoint path, so such requests are no longer reported as missing endpoints.
-   WSDL 2.0 operations and faults inherited through `interface/@extends` (one or several interfaces, directly or indirectly) are resolved: a bound operation declared on an extended interface gets its body and its response and fault examples instead of an empty `<soap:Body/>`, an `outfault` can reference a fault declared on an interface its own interface extends, and a binding whose interface declares no operations of its own no longer fails with "Cannot get portType from WSDL". Cycles in `extends` terminate, an operation inherited along two paths appears once, and operations with the same local name from interfaces of different namespaces stay distinct. `interface`, `extends` and operation `ref` QNames resolve in the namespace of their prefix; SOAP-mode conversions report `QNAME_NAMESPACE_MISMATCH` when the one of that local name is only defined in another namespace, and `INTERFACE_NOT_FOUND` for an `extends` that names no interface.
-   A WSDL 2.0 binding `<operation ref>` that names no operation of the binding's interface, or of one it extends, is no longer silent: its request keeps its name, URL and SOAPAction, its Body holds the placeholder named after the reference, e.g. `<tns:noSuchOperation xmlns:tns="urn:acme">The element or type could not be found tns:noSuchOperation</tns:noSuchOperation>`, instead of an empty `<soap:Body/>`, and SOAP-mode conversions report `INTERFACE_OPERATION_NOT_FOUND` (an HTTP GET request has no body). A binding whose `interface` names no interface gets that placeholder for each operation it lists, with one `INTERFACE_NOT_FOUND` warning, instead of failing the conversion.
-   A WSDL 2.0 SOAP binding without `wsoap:version` is SOAP 1.2, the default of WSDL 2.0 Part 2 section 5.4.4, instead of SOAP 1.1, e.g. wsdl20-reservations, unless its `wsoap:protocol` is the SOAP 1.1 HTTP binding (`http://www.w3.org/2006/01/soap11/bindings/HTTP/`), which stays SOAP 1.1; `wsoap:version="1.1"` stays SOAP 1.1 whatever the protocol. Its requests and examples get a `soap12:Envelope` (`http://www.w3.org/2003/05/soap-envelope`), SOAP 1.2 faults (`<soap12:Code><soap12:Value>soap12:Receiver</soap12:Value></soap12:Code>`), `soap12:mustUnderstand` on `wsoap:header` blocks, `settings.soapVersion: '1.2'` and the example `Content-Type` `application/soap+xml; charset=utf-8`. In HTTP mode the requests and examples of a WSDL 2.0 SOAP 1.2 binding (also one with `wsoap:version="1.2"`) carry `Content-Type: application/soap+xml; charset=utf-8` instead of `text/xml`, with the action as its `action` parameter on requests, e.g. `application/soap+xml; charset=utf-8; action="urn:acme:greet"`, and keep their `SOAPAction` header. Any other `wsoap:version`, e.g. `2.0`, is SOAP 1.2 too, and SOAP-mode conversions report it as `UNKNOWN_SOAP_VERSION` (`binding`, `version`). `wsoap:protocol` is read whichever prefix of the WSDL 2.0 SOAP namespace it is written with. `syncV3Collection` updates a request whose SOAP version changed in place (same name, else same action, unique among the unpaired SOAP requests) instead of adding a second one next to the orphaned old one; a SOAP 1.1 and a SOAP 1.2 request of one operation still pair with their own versions first. The HTTP-mode `action` parameter escapes `\` and `"`. WSDL 1.1 output is unchanged.
-   A WSDL 2.0 interface operation with several `outfault`s gets one fault example per interface fault they reference, in document order, e.g. `greet fault - badName` and `greet fault - busy`, instead of none, including faults declared on an interface it extends; outfaults referencing the same fault give one example. A fault whose `element` is not declared no longer fails the conversion with "Cannot read properties of undefined (reading 'name')": its example's detail holds the placeholder, e.g. `<tns:greetError xmlns:tns="urn:acme">The element or type could not be found tns:greetError</tns:greetError>`, and SOAP-mode conversions report it as `ELEMENT_NOT_FOUND` with `part: 'fault'`. An `outfault` whose `ref` names no fault is no longer dropped: its example is named after the reference, e.g. `greet fault - noSuchFault`, its detail holds the placeholder named after it, and SOAP-mode conversions report `INTERFACE_FAULT_NOT_FOUND`. An `outfault` `ref` resolves in the namespace of its prefix, and SOAP-mode conversions report `QNAME_NAMESPACE_MISMATCH` when that namespace defines no fault of its local name. A fault whose `element` is `#any`, `#none` or `#other`, or absent, names no detail element and still gets no example, and neither does an `infault`, which is sent to the service.
-   Every WSDL 1.1 port and WSDL 2.0 endpoint that references a binding gets its own folder, `{{<port>BaseUrl}}` variable and full copy of the binding's requests and examples, in document order, instead of only the first one, e.g. a `Prod` and a `Test` port on one binding, WCF `basicHttpEndpoint` next to `defaultBasic`, wsdl20/inheritance `mirrorEndpoint`, envelope-styles' Addressed ports and CXF hello_world (8 requests become 72), in both output modes and with every folder strategy. Two ports with the same binding and the same address (scheme and host compared case-insensitively) get one copy; ports without an address are each kept, and a reusable WSDL 2.0 binding keeps one copy per interface at an address. A reusable WSDL 2.0 binding (no `interface`) applied by services with different interfaces gives each service's endpoints the operations of that service's interface. `validateTransaction` validates each copy against the operation of the port its URL names. `syncV3Collection` keeps the user's requests of the port they had: a folder pairs by name, and in a collection without folders the requests of a binding whose single port was written at the root (the only folder is flattened) move into the new folder of the port their URL names (else, paired by name, the first one); requests the user added stay where they are.
-   `validateTransaction` validates a request against the operation of the port its URL names (its `{{<port>BaseUrl}}` variable or its address), so operations of bindings that share a SOAPAction no longer validate against another binding's operation, e.g. the rpc operations of i20-rpc, whose bodies differ per binding, now validate without mismatches.
-   Ports or endpoints with the same name in different services get separate folders and variables named `<service>.<port>`, e.g. `EU.SOAPEndpoint` with `{{EU.SOAPEndpointBaseUrl}}`, instead of sharing the first one's variable while the others got a literal URL. Port names used by one service only keep their folder and variable names; a qualified name that is another port's literal name gets a number, e.g. `EU.Main2`. `syncV3Collection` pairs a `<service>.<port>` folder with the `<port>` folder generated before.
-   SOAP endpoints that cannot be called over HTTP are no longer generated as HTTP requests: a binding whose `soap:binding`/`soap12:binding` `transport` or WSDL 2.0 `wsoap:protocol` is not HTTP (e.g. SOAP/JMS `http://www.w3.org/2010/soapjms/`, WCF net.tcp `http://schemas.microsoft.com/soap/tcp`, SMTP) is skipped and reported in SOAP-mode conversions as `NON_HTTP_TRANSPORT_SKIPPED` (`binding`, `transport`), and a port of a SOAP binding whose address has another URI scheme than `http`/`https` (e.g. `jms:`, `net.tcp:`, `net.pipe:`, `mailto:`, `urn:`) is skipped and reported as `NON_HTTP_ADDRESS_SKIPPED` (`service`, `port`, `address`). Every HTTP transport spelling, `http://schemas.xmlsoap.org/soap/https`, a missing transport and addresses without a scheme are kept. A binding whose only ports are skipped gets no requests, and no placeholder URL. Examples: the WCF fixture loses its two net.tcp folders and mtom_xop its `TestMtomJMSPort`.
-   A `wsoma:OptimizedMimeSerialization` policy attached to a WSDL 1.1 port or WSDL 2.0 endpoint, inline or through `wsp:PolicyReference`, gives that port's requests `settings.attachmentMode: 'mtom'`, as one on the binding does; the other ports of the binding keep their own mode.
-   A WSDL with a CDATA section holding `<` or `&`, in `wsdl:documentation`, `xsd:annotation`, `xsd:appinfo` or any other element, in one file or in an imported file of a folder, converts instead of failing with "Invalid format. Input must be valid XML". The merged definition keeps each CDATA section, and its text is used as written, never entity-decoded, e.g. the description `Ping <raw> & unescaped` for `<documentation>Ping <![CDATA[<raw> & unescaped]]></documentation>`. `validateTransaction` parses messages as before.
-   A `wsdl:documentation` that is numeric, boolean-looking, element-only, has only attributes or is repeated no longer fails the conversion with "Cannot get documentation from object" (service documentation) or becomes the description "Cannot get documentation from wsdl" (definitions documentation, e.g. SAP's `<sidl:sidl/>`), and numeric operation documentation is no longer dropped. The text is kept as written, e.g. `2024`, `007` (not `7`) or `true`, and element-only documentation gives no description, in WSDL 1.1 and WSDL 2.0.

### Changed

-   The collection description holds only the WSDL's own documentation. Conversion diagnostics are no longer appended to it, in either output mode.
-   Upgraded fast-xml-parser from 3.21.1 to 5.12.1, which fixes its known advisories, and write XML with fast-xml-builder. Entities are still left as written, and a document that declares an external entity is rejected.

## [v3.0.0] - 2026-10-21

### Breaking Changes

-   Drop support for node &lt; v22.

### Fixed

-   Upgraded libxmljs2 to v0.37.0 to support Node 24 and linux-arm64 binaries.

## [v2.2.2] - 2026-08-19

### Chore

-   Add npm publish GH action.

## [v2.2.1] - 2026-08-19

### Chore

-   Updated xmldom to @xmldom/xmldom.

## [v2.2.0] - 2025-09-24

-   Unlock dependency versions in package.json.

## [v2.1.0] - 2025-08-06

## [v2.0.0] - 2025-03-07

### Breaking Changes

-   Drop support for node &lt; v18.

## [v1.14.0] - 2024-12-09

### Added

-   [#10466](https://github.com/postmanlabs/postman-app-support/issues/10466) Added support for soap headers in request body

## [v1.13.1] - 2024-07-22

### Fixed

-   Fixed TypeError occurring for files with non UTF-8 encoding while parsing.

## [v1.13.0] - 2024-07-10

### Chore

-   Updated postman-collection to v4.4.0.

## [v1.12.3] - 2024-06-20

### Fixed

-   Updated direct access to constructor prototype props to class props to make sure minification with keepClass attributes doesn't affect conversion.

## [v1.12.2] - 2024-05-21

### Fixed

-   Upgraded libxmljs2 to v0.32.0 to support the arm64 binaries.

## [v1.12.1] - 2024-02-15

### Fixed

-   Downgraded libxmljs2 since latest version requires minimum node v18 and current package supports v16.

## [v1.12.0] - 2024-02-15

### Fixed

-   Fixed issue where UserErrors were reported as conversion errors.

## [v1.11.0] - 2024-01-18

## [v1.10.0] - 2023-06-27

### Added

-   [#11768](https://github.com/postmanlabs/postman-app-support/issues/11768) Added support for element and attribute prefixes for qualified schema types and elements.

### Fixed

-   Fixed issue where max stack size was reached while generating collection from certain WSDL definition.

## [v1.9.0] - 2023-05-04

### Added

-   Assigned user errors for various handled errors and updated error messaging to be more actionable. 

### Fixed

-   Fixed issue where conversion was failing with TypeError in case tns namespace is not defined correctly. 

## [v1.8.1] - 2023-04-17

### Added

-   GitHub Actions for Release management.

### Changed

-   Bumped up minimum Node version to 12.
-   Unit tests now run on Node versions 12, 16 and 18.

### Fixed

-   Fixed an issue where conversion failed with typeeror while resolving non defined variables.
-   Fixed an issue where circular references were not correctly identified while resolving elements.
-   Fixed an issue where for multiple binding namespaces conversion was failing.

## [1.8.0] - 2023-03-30

### Fixed

-   Fixed issue where conversion failed with RangeError: Maximum stack size reached when recursive elements were present.
-   Fixed issue where conversion failed with typeeror with path.includes is not a function.

## Previous Releases

Newer releases follow the [Keep a Changelog](https://keepachangelog.com) format.

#### v1.7.1 (March 02, 2023)

-   Improve performance by removing unnecessary deep copying of objects

#### v1.7.0 (January 10, 2023)

-   Upgrade libxmljs2 to support node 18

#### v1.6.0 (January 03, 2023)

-   Fixed issue [#11267](https://github.com/postmanlabs/postman-app-support/issues/11267) - WSDL Definition without a portType defined fails to import correctly in Postman

#### v1.5.0 (December 23, 2022)

-   Fixed issue [#11329](https://github.com/postmanlabs/postman-app-support/issues/11329) - Imported WSDL collection contains incorrect separator & URL is not decoded completely.

#### v1.4.0 (November 09, 2022)

-   Fixed issue where for certain definitions "Maximum stack limit reached" error was thrown.

#### v1.3.0 (October 19, 2022)

-   Fixed issue where for namespace defined twice corresponding bodies were not resolved correctly. postmanlabs/postman-app-support#11296
-   Updated release scripts.
-   Made remote ref resolution related options internal.

#### v1.2.0 (August 12, 2022)

-   Added an externally defined namespace (in root) used in the schema into the schema so the xsd2json process does not throw an error.
-   Removed non required file from npm module from being published.

#### v1.1.0 (April 18, 2022)

-   Stable release
-   Removed libxmljs from package.json

[Unreleased]: https://github.com/postmanlabs/wsdl-to-postman/compare/v3.0.0...HEAD

[v3.0.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.2...v3.0.0

[v2.2.2]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.1...v2.2.2

[v2.2.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.0...v2.2.1

[v2.2.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.1.0...v2.2.0

[v2.1.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.0.0...v2.1.0

[v2.0.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.14.0...v2.0.0

[v1.14.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.13.1...v1.14.0

[v1.13.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.13.0...v1.13.1

[v1.13.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.3...v1.13.0

[v1.12.3]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.2...v1.12.3

[v1.12.2]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.1...v1.12.2

[v1.12.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.0...v1.12.1

[v1.12.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.11.0...v1.12.0

[v1.11.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.10.0...v1.11.0

[v1.10.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.9.0...v1.10.0

[v1.9.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.8.1...v1.9.0

[v1.8.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/1.8.0...v1.8.1

[1.8.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.7.1...1.8.0
