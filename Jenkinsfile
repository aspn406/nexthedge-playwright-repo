// NextHedge test automation
// The app URL, Auth0 domain and test user come from Postgres (qa_test_db.test_automation_login_page),
// row env_name = TEST_ENV and application_id/projectname = NextHedge (scripts/db-env.mjs). Jenkins only needs
// to reach that database: DB_HOST / DB_PORT / DB_USER below, and the password in the Jenkins credential DB_PASSWORD.
pipeline {
    agent any

    options {
        timeout(time: 2, unit: 'HOURS')          // UI-SUB-* walk every subcategory and can take a while
        buildDiscarder(logRotator(numToKeepStr: '30'))
        timestamps()
    }

    parameters {
        choice(name: 'TEST_ENV', choices: ['STG_nxthedge', 'Prod_nxthedge'], description: 'env_name row in test_automation_login_page')
        choice(name: 'SUITE', choices: ['smoke', 'api', 'ui', 'all'], description: 'Which suite to run (ignored when SPEC or GREP is set)')
        string(name: 'SPEC', defaultValue: '', description: 'Optional spec file(s), e.g. tests/ui/search.spec.ts')
        string(name: 'GREP', defaultValue: '', description: 'Optional test id / title filter, e.g. UI-SRC-05 or "UI-SRC|UI-NAV"')
        choice(name: 'BROWSER', choices: ['chromium', 'firefox', 'webkit'], description: 'Browser for the UI tests')
        string(name: 'WORKERS', defaultValue: '1', description: 'Playwright workers (staging maps are slow under load: 1-2)')
    }

    environment {
        CI = 'true'
        DOTENV_QUIET = 'true'
        // Database that holds the login rows - must be reachable from the Jenkins agent
        // (the laptop uses an SSH tunnel on localhost:5433; the agent normally connects to the DB host directly)
        DB_HOST = '10.15.0.54'
        DB_PORT = '5432'
        DB_NAME = 'qa_test_db'
        DB_USER = 'qa_test_db_user'
        API_BASE_PATH = '/pm-backend/api/v1'
        // Playwright needs Node.js 20+. When the agent's Node is older, the Install stage downloads this version
        // into the workspace (.node/, kept between builds); it comes first on the PATH for every stage.
        NODE_VERSION = '22.11.0'
        PATH = "${env.WORKSPACE}/.node/bin:${env.PATH}"
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                sh 'rm -rf playwright-report test-results allure-results dm-report playwright/.auth'
            }
        }

        stage('Install') {
            steps {
                sh '''
                    set -e
                    major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
                    if [ "$major" -lt 20 ]; then
                        echo "Agent Node.js is $(node --version 2>/dev/null || echo missing); Playwright needs 20+ -> using Node.js v$NODE_VERSION in $WORKSPACE/.node"
                        case "$(uname -m)" in
                            x86_64) arch=x64 ;;
                            aarch64|arm64) arch=arm64 ;;
                            *) echo "Unsupported CPU $(uname -m)"; exit 1 ;;
                        esac
                        rm -rf "$WORKSPACE/.node" && mkdir -p "$WORKSPACE/.node"
                        url="https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz"
                        curl -fsSL "$url" | tar -xJ --strip-components=1 -C "$WORKSPACE/.node"
                    fi
                    echo "node $(node --version), npm $(npm --version) from $(command -v node)"
                '''
                sh 'npm ci'
                // --with-deps installs the browser's Linux libraries and needs root/sudo; without it, install the
                // browser only (fine when the libraries are already on the agent)
                sh "npx playwright install --with-deps ${params.BROWSER} || npx playwright install ${params.BROWSER}"
            }
        }

        stage('Check DB settings') {
            steps {
                // Jenkins credential DB_PASSWORD (Secret text, System / global): the qa_test_db password
                withCredentials([string(credentialsId: 'DB_PASSWORD', variable: 'DB_PASSWORD')]) {
                    // fails fast if the DB is unreachable or the TEST_ENV row is missing; prints no secrets
                    sh 'TEST_ENV="$TEST_ENV" node scripts/db-env.mjs > /dev/null'
                }
            }
        }

        stage('Execute Tests') {
            steps {
                withCredentials([string(credentialsId: 'DB_PASSWORD', variable: 'DB_PASSWORD')]) {
                    script {
                        def suites = [
                            smoke: '--grep @smoke',
                            api  : '--project=api',
                            ui   : '--project="ui-*"',
                            all  : '',
                        ]
                        def args = []
                        if (params.SPEC?.trim()) args << params.SPEC.trim()
                        if (params.GREP?.trim()) args << "--grep \"${params.GREP.trim()}\""
                        if (args.isEmpty()) args << suites[params.SUITE]
                        args << "--workers=${params.WORKERS}"

                        // exit code 1 = some tests failed -> UNSTABLE (reports still published); anything else = broken run
                        def rc = sh(returnStatus: true, script: "TEST_ENV=\"${params.TEST_ENV}\" BROWSER=\"${params.BROWSER}\" npx playwright test ${args.join(' ')}")
                        if (rc == 1) {
                            unstable('Some tests failed - see the Playwright / Allure report')
                        } else if (rc != 0) {
                            error("Playwright exited with code ${rc}")
                        }
                    }
                }
            }
        }
    }

    post {
        always {
            publishHTML(target: [reportDir: 'playwright-report', reportFiles: 'index.html', reportName: 'Playwright Report', keepAll: true, allowMissing: true, alwaysLinkToLastBuild: true])
            // DM report (runs that include dm-query.api.spec.ts)
            publishHTML(target: [reportDir: 'dm-report', reportFiles: 'index.html', reportName: 'DM Query Report', keepAll: true, allowMissing: true, alwaysLinkToLastBuild: true])
            allure(results: [[path: 'allure-results']])
            // never archive playwright/.auth (session token)
            archiveArtifacts(artifacts: 'test-results/**, dm-report/**', allowEmptyArchive: true)
        }
    }
}
