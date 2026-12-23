'use strict';
module.exports = {
  ...require('./project'),
  ...require('./check'),
  ...require('./dev'),
  ...require('./create'),
  ...require('./upgrade'),
};
