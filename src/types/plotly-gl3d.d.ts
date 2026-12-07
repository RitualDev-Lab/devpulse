declare module "plotly.js-gl3d-dist-min" {
  import type { Config, Data, Layout, PlotlyHTMLElement, Root } from "plotly.js";

  const Plotly: {
    react: (
      root: Root,
      data: Data[],
      layout?: Partial<Layout>,
      config?: Partial<Config>
    ) => Promise<PlotlyHTMLElement>;
    newPlot: (
      root: Root,
      data: Data[],
      layout?: Partial<Layout>,
      config?: Partial<Config>
    ) => Promise<PlotlyHTMLElement>;
    purge: (root: Root) => void;
    Plots: {
      resize: (root: Root) => Promise<void> | void;
    };
  };

  export default Plotly;
}
