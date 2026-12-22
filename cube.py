# Cube configuration options: https://cube.dev/docs/config

import os

from cube import config


@config('semantic_layer_sync')
def sls(ctx: dict) -> list:
    return [
      {
        "name": "Tableau Cloud Sync",
        "type": "tableau-cloud",
        "config": {
          "database": "Cube Cloud: sanjeev-bigquery-testing",
          "region": "10ay",
          "site": "cube",
          "personalAccessToken": "wp-engine-demo",
          "personalAccessTokenSecret": os.environ['CUBE_SLS_TABLEAU_CLOUD_PERSONAL_ACCESS_TOKEN_SECRET']
        }
      }
    ]