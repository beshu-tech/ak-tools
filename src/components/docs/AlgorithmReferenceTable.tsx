import { ALGORITHM_INFO, SUPPORTED_ALGORITHMS } from "../../types/activationKey";

/** Compact reference table of supported signing algorithms, driven by ALGORITHM_INFO. */
export function AlgorithmReferenceTable() {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">Supported activation key signature algorithms</caption>
        <thead>
          <tr className="border-b text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-medium">
              Algorithm
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Family
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Standard
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Public key
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Signature
            </th>
            <th scope="col" className="py-2 font-medium">
              Notes
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {SUPPORTED_ALGORITHMS.map((alg) => {
            const info = ALGORITHM_INFO[alg];
            return (
              <tr key={alg} className="align-top">
                <td className="py-2 pr-4 font-mono font-medium text-foreground whitespace-nowrap">
                  {info.id}
                </td>
                <td className="py-2 pr-4 whitespace-nowrap">{info.family}</td>
                <td className="py-2 pr-4 whitespace-nowrap">{info.standard}</td>
                <td className="py-2 pr-4 font-mono whitespace-nowrap">{info.publicKeyBytes} B</td>
                <td className="py-2 pr-4 font-mono whitespace-nowrap">{info.signatureBytes} B</td>
                <td className="py-2 text-muted-foreground">{info.summary}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
