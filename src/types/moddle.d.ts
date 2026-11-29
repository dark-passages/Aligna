declare module 'bpmn-moddle' {
  export class BpmnModdle {
    constructor(packages?: Record<string, unknown>, options?: Record<string, unknown>);
    fromXML(xml: string): Promise<{ rootElement: any; warnings: any[]; elementsById: Record<string, any> }>;
    toXML(element: any, options?: { format?: boolean }): Promise<{ xml: string }>;
    create(descriptor: string, attrs?: Record<string, unknown>): any;
  }
}

declare module 'dmn-moddle' {
  export class DmnModdle {
    constructor(packages?: Record<string, unknown>, options?: Record<string, unknown>);
    fromXML(xml: string): Promise<{ rootElement: any; warnings: any[]; elementsById: Record<string, any> }>;
    toXML(element: any, options?: { format?: boolean }): Promise<{ xml: string }>;
    create(descriptor: string, attrs?: Record<string, unknown>): any;
  }
}

declare module 'camunda-bpmn-moddle/resources/camunda.json' {
  const pkg: Record<string, any>;
  export default pkg;
}

declare module 'camunda-dmn-moddle/resources/camunda.json' {
  const pkg: Record<string, any>;
  export default pkg;
}
