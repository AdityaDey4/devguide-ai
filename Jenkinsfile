// CI for DevGuide AI: the same checks as .github/workflows/ci.yml.
// Deploy stages come later, once CI runs green here.
pipeline {
  agent any

  options {
    // A newer build of the same branch aborts the older one.
    disableConcurrentBuilds(abortPrevious: true)
    timeout(time: 20, unit: 'MINUTES')
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    // Placeholders only: lint, typecheck, build and unit tests never talk to
    // Supabase. Real keys are never needed (or wanted) in CI.
    NEXT_PUBLIC_SUPABASE_URL      = 'http://127.0.0.1:54321'
    NEXT_PUBLIC_SUPABASE_ANON_KEY = 'ci-placeholder'
    SUPABASE_SERVICE_ROLE_KEY     = 'ci-placeholder'
    DATABASE_URL                  = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
    NEXT_TELEMETRY_DISABLED       = '1'
  }

  stages {
    stage('Install') {
      steps {
        sh 'node --version && npm --version'
        sh 'npm ci --no-audit --no-fund'
      }
    }
    stage('Format') {
      steps { sh 'npm run format:check' }
    }
    stage('Lint') {
      steps { sh 'npm run lint' }
    }
    stage('Typecheck') {
      // Generates the route types (LayoutProps, PageProps) the typecheck needs.
      steps { sh 'npx next typegen && npm run typecheck' }
    }
    stage('Build') {
      steps { sh 'npm run build' }
    }
    stage('Test') {
      // Unit tests run offline (no database, no network).
      steps { sh 'npm test' }
    }
  }

  post {
    success { echo "✅ CI passed on ${env.BRANCH_NAME ?: 'this build'}" }
    failure { echo "❌ CI failed on ${env.BRANCH_NAME ?: 'this build'}" }
  }
}
