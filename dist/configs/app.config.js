const appConfig = {
    /**
     * server port
     */
    PORT: Number(process.env.PORT) || 3001,
    /**
     * ngilangin properti sourceUrl di response
     *
     * jika true:
     *  {
     *    {...props}
     *    sourceUrl: "..."
     *  }
     *
     * jika false:
     *  {
     *    {...props}
     *  }
     */
    sourceUrl: false,
};
export default appConfig;
